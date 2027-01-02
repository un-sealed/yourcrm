import { and, asc, eq, isNull } from "drizzle-orm"
import type { Database } from "../client"
import { aiConnections, systemAuditEvents, type AiConnectionRow } from "../schema/ai-connections"
import {
  getIntegrationCipher,
  IntegrationCredentialCryptoError,
  maskIntegrationSecret,
  type IntegrationCipher,
} from "./integrations-repository"

/**
 * Installation-wide AI provider connections (0420_system_admin_ai.sql),
 * managed by system admins.
 *
 * The API key is sealed with the integrations cipher (AES-256-GCM over
 * ENCRYPTION_KEY) on the way in and opened only by `findActiveWithKey`, the
 * one read the AI composition roots use. Every other read returns
 * `AiConnection` — the row with the sealed columns stripped — so a key can't
 * leak through a list or detail response by accident.
 */

/** A connection as every caller except the composition root sees it. */
export type AiConnection = {
  id: string
  name: string
  baseUrl: string
  model: string
  /** Masked key, e.g. `kira_…c50c`. */
  keyHint: string
  isActive: boolean
  lastTestedAt: Date | null
  lastTestOk: boolean | null
  lastTestMessage: string | null
  createdAt: Date
  updatedAt: Date
  createdBy: string | null
  updatedBy: string | null
}

/** A connection with its key opened — composition roots only. */
export type ActiveAiConnection = AiConnection & { apiKey: string }

/** `apiKey` is null when it cannot be opened: see `findActiveWithKey`. */
export type ActiveAiConnectionOrSealed = AiConnection & { apiKey: string | null }

export type CreateAiConnectionInput = {
  name: string
  baseUrl: string
  model: string
  apiKey: string
}

export type UpdateAiConnectionInput = {
  name?: string
  baseUrl?: string
  model?: string
  /** Replaces the sealed key when present. */
  apiKey?: string
  lastTestedAt?: Date | null
  lastTestOk?: boolean | null
  lastTestMessage?: string | null
}

function toConnection(row: AiConnectionRow): AiConnection {
  return {
    id: row.id,
    name: row.name,
    baseUrl: row.baseUrl,
    model: row.model,
    keyHint: row.secretHint,
    isActive: row.isActive,
    lastTestedAt: row.lastTestedAt,
    lastTestOk: row.lastTestOk,
    lastTestMessage: row.lastTestMessage,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    createdBy: row.createdBy,
    updatedBy: row.updatedBy,
  }
}

export function createAiConnectionsRepository(cipher: IntegrationCipher = getIntegrationCipher()) {
  function sealedColumns(apiKey: string) {
    const sealed = cipher.seal(apiKey.trim())
    return {
      secretAlgorithm: sealed.algorithm,
      secretKeyVersion: sealed.keyVersion,
      secretCiphertext: sealed.ciphertext,
      secretIv: sealed.iv,
      secretAuthTag: sealed.authTag,
      secretHint: maskIntegrationSecret(apiKey),
    }
  }

  const live = () => isNull(aiConnections.deletedAt)

  return {
    async list(db: Database): Promise<AiConnection[]> {
      const rows = await db
        .select()
        .from(aiConnections)
        .where(live())
        .orderBy(asc(aiConnections.createdAt))
        .limit(200)
      return rows.map(toConnection)
    },

    async findById(db: Database, id: string): Promise<AiConnection | null> {
      const rows = await db
        .select()
        .from(aiConnections)
        .where(and(live(), eq(aiConnections.id, id)))
        .limit(1)
      return rows[0] ? toConnection(rows[0]) : null
    },

    /** Opens the key of one connection — for "test" and "list models" calls. */
    async findWithKey(db: Database, id: string): Promise<ActiveAiConnection | null> {
      const rows = await db
        .select()
        .from(aiConnections)
        .where(and(live(), eq(aiConnections.id, id)))
        .limit(1)
      const row = rows[0]
      return row ? { ...toConnection(row), apiKey: openKey(row) } : null
    },

    /**
     * The installation's active connection with its key opened, or null.
     *
     * A key sealed with another ENCRYPTION_KEY (a backup restored on a new
     * server) comes back as `apiKey: null`, not as an error: every AI page asks
     * for this, and the ones that only read have no use for the key.
     */
    async findActiveWithKey(db: Database): Promise<ActiveAiConnectionOrSealed | null> {
      const rows = await db
        .select()
        .from(aiConnections)
        .where(and(live(), eq(aiConnections.isActive, true)))
        .limit(1)
      const row = rows[0]
      if (!row) return null
      try {
        return { ...toConnection(row), apiKey: openKey(row) }
      } catch (err) {
        if (!(err instanceof IntegrationCredentialCryptoError)) throw err
        return { ...toConnection(row), apiKey: null }
      }
    },

    async create(
      db: Database,
      input: CreateAiConnectionInput,
      actorId?: string,
    ): Promise<AiConnection> {
      const rows = await db
        .insert(aiConnections)
        .values({
          name: input.name.trim(),
          baseUrl: input.baseUrl.trim(),
          model: input.model.trim(),
          ...sealedColumns(input.apiKey),
          ...(actorId === undefined ? {} : { createdBy: actorId, updatedBy: actorId }),
        })
        .returning()
      const row = rows[0]
      if (!row) throw new Error("aiConnections.create: insert returned no rows")
      return toConnection(row)
    },

    async update(
      db: Database,
      id: string,
      input: UpdateAiConnectionInput,
      actorId?: string,
    ): Promise<AiConnection | null> {
      const values: Record<string, unknown> = { updatedAt: new Date() }
      if (input.name !== undefined) values.name = input.name.trim()
      if (input.baseUrl !== undefined) values.baseUrl = input.baseUrl.trim()
      if (input.model !== undefined) values.model = input.model.trim()
      if (input.apiKey !== undefined) Object.assign(values, sealedColumns(input.apiKey))
      if (input.lastTestedAt !== undefined) values.lastTestedAt = input.lastTestedAt
      if (input.lastTestOk !== undefined) values.lastTestOk = input.lastTestOk
      if (input.lastTestMessage !== undefined) values.lastTestMessage = input.lastTestMessage
      if (actorId !== undefined) values.updatedBy = actorId
      const rows = await db
        .update(aiConnections)
        .set(values)
        .where(and(live(), eq(aiConnections.id, id)))
        .returning()
      return rows[0] ? toConnection(rows[0]) : null
    },

    /**
     * Make `id` the only active connection, or deactivate all
     * with `null` (back to the environment fallback). One transaction, so the
     * one-active unique index never sees two at once.
     */
    async setActive(
      db: Database,
      id: string | null,
      actorId?: string,
    ): Promise<AiConnection | null> {
      return db.transaction(async (tx) => {
        await tx
          .update(aiConnections)
          .set({ isActive: false, updatedAt: new Date() })
          .where(and(live(), eq(aiConnections.isActive, true)))
        if (id === null) return null
        const rows = await tx
          .update(aiConnections)
          .set({
            isActive: true,
            updatedAt: new Date(),
            ...(actorId === undefined ? {} : { updatedBy: actorId }),
          })
          .where(and(live(), eq(aiConnections.id, id)))
          .returning()
        return rows[0] ? toConnection(rows[0]) : null
      })
    },

    async softDelete(db: Database, id: string, actorId?: string): Promise<void> {
      await db
        .update(aiConnections)
        .set({
          deletedAt: new Date(),
          isActive: false,
          updatedAt: new Date(),
          ...(actorId === undefined ? {} : { updatedBy: actorId }),
        })
        .where(and(live(), eq(aiConnections.id, id)))
    },

    /** Record a system-admin action (never pass secrets). */
    async writeSystemAudit(
      db: Database,
      input: {
        actorId?: string
        action: string
        object: string
        recordId?: string
        before?: unknown
        after?: unknown
        correlationId?: string
      },
    ): Promise<void> {
      await db.insert(systemAuditEvents).values({
        actorId: input.actorId ?? null,
        action: input.action,
        object: input.object,
        recordId: input.recordId ?? null,
        before: input.before ?? null,
        after: input.after ?? null,
        correlationId: input.correlationId ?? null,
      })
    },
  }

  function openKey(row: AiConnectionRow): string {
    return cipher.open({
      algorithm: "aes-256-gcm",
      keyVersion: row.secretKeyVersion,
      ciphertext: row.secretCiphertext,
      iv: row.secretIv,
      authTag: row.secretAuthTag,
    })
  }
}

export type AiConnectionsRepository = ReturnType<typeof createAiConnectionsRepository>
