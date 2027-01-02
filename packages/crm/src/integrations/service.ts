import { createHash } from "node:crypto"
import { createEvent, getEventBus } from "@unsealed-crm/events"
import { IntegrationProviderError } from "@unsealed-crm/integrations"
import { requirePermission } from "@unsealed-crm/permissions"
import { integrationChannels, type IntegrationChannels } from "./channels"
import { IntegrationEvents } from "./event-names"
import {
  connectIntegrationSchema,
  integrationConnectionQuerySchema,
  rotateIntegrationCredentialsSchema,
  updateIntegrationConnectionSchema,
} from "./schemas"
import type { IntegrationProviderSummaryDto } from "./schemas"
import { toStorable } from "./storable"
import { IntegrationSignatureError, requireIntegrationWebhookAuthentic } from "./webhook-signature"
import type {
  IntegrationConnectHookInput,
  IntegrationConnectHookResult,
  IntegrationConnectionListResult,
  IntegrationConnectionRecord,
  IntegrationCredentialMetadataRecord,
  IntegrationProviderPort,
  IntegrationsServiceContext,
  IntegrationsServiceDeps,
  IntegrationWebhookEventRecord,
} from "./types"

/* ------------------------------- errors ------------------------------- */

export class IntegrationConnectionNotFoundError extends Error {
  readonly code = "NOT_FOUND"
  constructor(readonly connectionId: string) {
    super("This connection no longer exists.")
    this.name = "IntegrationConnectionNotFoundError"
  }
}

/**
 * Asked for a provider this server does not have. Also what remains of a
 * simulated connection once the same workspace runs in production.
 */
export class IntegrationProviderNotRegisteredError extends Error {
  readonly code = "NOT_FOUND"
  constructor(readonly providerId: string) {
    super("This kind of connection is not available on this server.")
    this.name = "IntegrationProviderNotRegisteredError"
  }
}

/**
 * P0 is API-key only. OAuth needs callback routing and a public URL this
 * deployment does not have — see the extension-point note in
 * `packages/integrations/src/provider.ts`.
 */
export class IntegrationOAuthNotSupportedError extends Error {
  readonly code = "NOT_IMPLEMENTED"
  constructor(readonly providerId: string) {
    super("This service needs a sign-in that is not supported yet.")
    this.name = "IntegrationOAuthNotSupportedError"
  }
}

/** The provider rejected the credential or was unreachable. The message is for the admin. */
export class IntegrationConnectFailedError extends Error {
  readonly code = "INTEGRATION_CONNECT_FAILED"
  constructor(reason: string) {
    super(reason)
    this.name = "IntegrationConnectFailedError"
  }
}

/** One account at the provider has one connection per workspace. */
export class IntegrationAlreadyConnectedError extends Error {
  readonly code = "ALREADY_CONNECTED"
  constructor(account: string) {
    super(`${account} is already connected. Open that connection to change it.`)
    this.name = "IntegrationAlreadyConnectedError"
  }
}

/** The change cannot be made or checked without the secret, and nobody can read the stored one. */
export class IntegrationSecretRequiredError extends Error {
  readonly code = "SECRET_REQUIRED"
  constructor(secretLabel = "API key") {
    // "Password" reads as a word inside the sentence, "API key" stays as it is.
    const label = /^[A-Z][a-z]/.test(secretLabel)
      ? secretLabel.charAt(0).toLowerCase() + secretLabel.slice(1)
      : secretLabel
    super(`Enter the ${label} again to do this.`)
    this.name = "IntegrationSecretRequiredError"
  }
}

export class IntegrationWebhookNotSupportedError extends Error {
  readonly code = "WEBHOOK_NOT_SUPPORTED"
  constructor(providerId: string) {
    super(`provider "${providerId}" does not accept inbound webhooks`)
    this.name = "IntegrationWebhookNotSupportedError"
  }
}

export class IntegrationWebhookHandlerError extends Error {
  readonly code = "WEBHOOK_HANDLER_FAILED"
  constructor(reason: string) {
    super(`webhook handler failed: ${reason}`)
    this.name = "IntegrationWebhookHandlerError"
  }
}

/** The same delivery is being handled at this moment. The provider should send it again later. */
export class IntegrationWebhookBusyError extends Error {
  readonly code = "WEBHOOK_BUSY"
  constructor() {
    super("this delivery is still being processed")
    this.name = "IntegrationWebhookBusyError"
  }
}

/* ------------------------------ helpers ------------------------------- */

/**
 * Strip any secret that a careless provider echoed into an error message
 * before it reaches `last_error`, an audit row or a log line.
 */
export function redactIntegrationSecrets(
  message: string,
  ...secrets: (string | null | undefined)[]
): string {
  let output = message
  for (const secret of secrets) {
    if (secret && secret.length >= 8) output = output.split(secret).join("[redacted]")
  }
  return output.slice(0, 2000)
}

function reasonOf(err: unknown, ...secrets: (string | null | undefined)[]): string {
  const raw = err instanceof Error ? err.message : String(err)
  return redactIntegrationSecrets(raw, ...secrets)
}

/** Why connecting failed, in words for the admin. See `IntegrationProviderError`. */
function connectReasonOf(
  provider: IntegrationProviderPort,
  err: unknown,
  ...secrets: (string | null | undefined)[]
): string {
  const reason = reasonOf(err, ...secrets)
  if (err instanceof IntegrationProviderError) return reason
  return `${provider.displayName} did not accept the connection: ${reason}`
}

/** Settings that decide where the stored secret goes. */
function movesSecret(
  provider: IntegrationProviderPort,
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): boolean {
  return (provider.configFields ?? []).some(
    (field) =>
      field.bindsSecret === true &&
      JSON.stringify(before[field.name]) !== JSON.stringify(after[field.name]),
  )
}

/**
 * The usual hint is the start and the end of the secret, kept readable in the
 * database. Of a password that is most of it, so there the hint says nothing.
 */
function hintFor(provider: IntegrationProviderPort): { hint?: string } {
  return provider.secretIsPassword ? { hint: "••••" } : {}
}

/**
 * How long a delivery may sit in `received` before it counts as interrupted.
 * Handlers finish in seconds; this outlives the slowest of them.
 */
const WEBHOOK_PROCESSING_LIMIT_MS = 2 * 60 * 1000

function asConfigRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {}
  return { ...(value as Record<string, unknown>) }
}

function safeJsonParse(body: string): unknown {
  try {
    return JSON.parse(body) as unknown
  } catch {
    return body
  }
}

function headerValue(
  headers: Readonly<Record<string, string>>,
  name: string | undefined,
): string | null {
  if (!name) return null
  return headers[name.toLowerCase()] ?? null
}

/** Deterministic fallback idempotency key for providers that send no id. */
function bodyFingerprint(rawBody: string): string {
  return `sha256:${createHash("sha256").update(rawBody, "utf8").digest("hex").slice(0, 48)}`
}

/* ------------------------------ contract ------------------------------ */

export type IntegrationConnectionDetail = {
  connection: IntegrationConnectionRecord
  /** Masked metadata only — this payload can never contain a secret. */
  credentials: IntegrationCredentialMetadataRecord[]
  webhookEvents: IntegrationWebhookEventRecord[]
  /** Path the provider should POST to. Public; carries no secret. */
  webhookPath: string | null
}

/** One verified inbound delivery, as returned to the webhook endpoint. */
export type IntegrationWebhookIngestRequest = {
  connectionId: string
  /** Lower-cased request headers. */
  headers: Readonly<Record<string, string>>
  /** EXACT request body bytes — the HMAC is computed over these. */
  rawBody: string
  correlationId?: string
}

export type IntegrationWebhookIngestResult = {
  status: "processed" | "ignored" | "duplicate"
  connectionId: string
  providerId: string
  providerEventId: string
  eventType: string | null
}

/** Public webhook path for a connection. Kept in one place. */
export function integrationWebhookPath(connectionId: string): string {
  return `/api/v1/integrations/${connectionId}/webhook`
}

/* ------------------------------ service ------------------------------- */

function permissionOf(ctx: IntegrationsServiceContext) {
  return {
    workspaceId: ctx.workspaceId,
    actorId: ctx.actorId,
    role: ctx.role ?? "viewer",
    object: "integration",
    // Spec 31 §8: integrations are admin-only. Every method but one —
    // including the read paths — gates on `admin`, so a member cannot
    // enumerate which vendors a workspace is wired to. `getChannels()` only
    // needs `read`, because it names no vendor and every page needs it.
    action: "admin" as const,
  }
}

/**
 * Integrations domain service (spec 31-integrations, P0).
 *
 * Every session method:
 *  1. calls `requirePermission()` FIRST with the `admin` action
 *     (`getChannels()`: `read`);
 *  2. works through the injected stores and the provider catalogue;
 *  3. emits the domain event via `IntegrationEvents` (never a literal);
 *  4. writes an audit row with before/after (mutations only).
 *
 * `ingestWebhook()` is the ONE exception and takes no `ServiceContext` on
 * purpose: its caller is the provider, not a user, so there is no session to
 * gate. Its authentication is the constant-time HMAC check, which runs before
 * anything is read, written or dispatched — the same "authenticate first"
 * rule, enforced with the only credential a machine caller has. The public
 * form submission path (`forms/service.ts`) sets the same precedent.
 */
export function createIntegrationsService(deps: IntegrationsServiceDeps) {
  const events = deps.events ?? getEventBus()
  const now = deps.now ?? (() => new Date())

  function requireProvider(providerId: string): IntegrationProviderPort {
    const provider = deps.providers.get(providerId)
    if (!provider) throw new IntegrationProviderNotRegisteredError(providerId)
    return provider
  }

  async function loadConnection(
    ctx: IntegrationsServiceContext,
    id: string,
  ): Promise<IntegrationConnectionRecord> {
    const found = await deps.store.findById(ctx.workspaceId, id)
    if (!found) throw new IntegrationConnectionNotFoundError(id)
    return found
  }

  /**
   * Ask the provider whether these settings work with this secret. Nothing
   * is stored as working before this has passed.
   */
  async function verify(
    provider: IntegrationProviderPort,
    input: IntegrationConnectHookInput,
    webhookSecret?: string,
  ): Promise<IntegrationConnectHookResult> {
    try {
      return await provider.connect(input)
    } catch (err) {
      throw new IntegrationConnectFailedError(
        connectReasonOf(provider, err, input.secret, webhookSecret),
      )
    }
  }

  /** The connection values that follow from a passed {@link verify}. */
  function verifiedValues(
    config: Record<string, unknown>,
    result: IntegrationConnectHookResult,
  ): Record<string, unknown> {
    return {
      status: "connected",
      connectedAt: now(),
      disconnectedAt: null,
      lastError: null,
      lastErrorAt: null,
      externalAccountId: result.externalAccountId ?? null,
      config: result.config ? asConfigRecord(result.config) : config,
    }
  }

  /**
   * The connection this workspace had for the same account before, when it was
   * given up. Throws when that one works.
   */
  async function earlierConnectionOf(
    ctx: IntegrationsServiceContext,
    providerId: string,
    id: string,
    account: unknown,
  ): Promise<IntegrationConnectionRecord | null> {
    if (typeof account !== "string") return null
    const { data } = await deps.store.list(ctx.workspaceId, { providerId, limit: 200 })
    const other = data.find((row) => row.id !== id && row.externalAccountId === account)
    if (other?.status === "connected") throw new IntegrationAlreadyConnectedError(account)
    return other ?? null
  }

  /** A connection moves to this account, so one that was given up lets go of it. */
  async function takeAccount(
    ctx: IntegrationsServiceContext,
    connection: IntegrationConnectionRecord,
    account: unknown,
  ): Promise<void> {
    const earlier = await earlierConnectionOf(ctx, connection.providerId, connection.id, account)
    if (!earlier) return
    await deps.store.update(ctx.workspaceId, earlier.id, { externalAccountId: null }, ctx.actorId)
  }

  async function save(
    ctx: IntegrationsServiceContext,
    connection: IntegrationConnectionRecord,
    values: Record<string, unknown>,
  ): Promise<IntegrationConnectionRecord> {
    const { providerId, id } = connection
    const saved = await deps.store
      .update(ctx.workspaceId, id, values, ctx.actorId)
      .catch(async (error: unknown) => {
        // The database allows one connection per account. After a double click
        // the other try was faster, and this finds it.
        await earlierConnectionOf(ctx, providerId, id, values.externalAccountId)
        throw error
      })
    if (!saved) throw new IntegrationConnectionNotFoundError(id)
    return saved
  }

  async function detailOf(
    workspaceId: string,
    connection: IntegrationConnectionRecord,
  ): Promise<IntegrationConnectionDetail> {
    const provider = deps.providers.get(connection.providerId)
    const [credentials, webhookEvents] = await Promise.all([
      deps.credentials.listMetadata(workspaceId, connection.id),
      deps.webhooks.list(workspaceId, connection.id, 25),
    ])
    return {
      connection,
      credentials,
      webhookEvents,
      webhookPath: provider?.webhook ? integrationWebhookPath(connection.id) : null,
    }
  }

  /** The catalogue: whatever is registered, never a hardcoded vendor list. */
  async function listProviders(
    ctx: IntegrationsServiceContext,
  ): Promise<IntegrationProviderSummaryDto[]> {
    requirePermission(permissionOf(ctx))
    const installed = await deps.store.list(ctx.workspaceId, { limit: 200 })
    const counts = new Map<string, number>()
    for (const connection of installed.data) {
      if (connection.status !== "connected") continue
      counts.set(connection.providerId, (counts.get(connection.providerId) ?? 0) + 1)
    }
    return deps.providers.list().map((provider) => ({
      id: provider.id,
      displayName: provider.displayName,
      description: provider.description ?? null,
      category: provider.category,
      capabilities: [...provider.capabilities],
      authKind: provider.authKind,
      secretLabel: provider.secretLabel ?? null,
      secretHelp: provider.secretHelp ?? null,
      configFields: (provider.configFields ?? []).map((field) => ({
        ...field,
        options: field.options ? [...field.options] : undefined,
      })),
      simulated: provider.simulated === true,
      docsUrl: provider.docsUrl ?? null,
      supportsWebhooks: provider.webhook !== undefined,
      webhookHelp: provider.webhook?.setupHelp ?? null,
      connectionCount: counts.get(provider.id) ?? 0,
    }))
  }

  /**
   * Which channels people can use right now. For every member, so that the
   * app can hide or explain what would fail.
   */
  async function getChannels(ctx: IntegrationsServiceContext): Promise<IntegrationChannels> {
    requirePermission({ ...permissionOf(ctx), action: "read" })
    const installed = await deps.store.list(ctx.workspaceId, { limit: 200, order: "asc" })
    return integrationChannels(deps.providers.list(), installed.data)
  }

  async function listConnections(
    ctx: IntegrationsServiceContext,
    rawQuery: unknown,
  ): Promise<IntegrationConnectionListResult> {
    requirePermission(permissionOf(ctx))
    const query = integrationConnectionQuerySchema.parse(rawQuery)
    return deps.store.list(ctx.workspaceId, query)
  }

  async function getConnection(
    ctx: IntegrationsServiceContext,
    id: string,
  ): Promise<IntegrationConnectionDetail> {
    requirePermission(permissionOf(ctx))
    return detailOf(ctx.workspaceId, await loadConnection(ctx, id))
  }

  /**
   * Remove earlier attempts to connect this provider that never worked. Every
   * typing error would otherwise leave one more broken connection in the list.
   * A new attempt has a row of its own, so that a secret can never end up with
   * the settings of somebody else's attempt.
   */
  async function dropFailedAttempts(
    ctx: IntegrationsServiceContext,
    providerId: string,
  ): Promise<void> {
    const failed = await deps.store.list(ctx.workspaceId, {
      providerId,
      status: "error",
      limit: 200,
    })
    for (const row of failed.data) {
      // One that worked before has a history, and it may work again.
      if (!row.connectedAt) await deps.store.softDelete(ctx.workspaceId, row.id, ctx.actorId)
    }
  }

  /**
   * Install a provider for this workspace.
   *
   * The connection row is created first (status `disconnected`) so the
   * provider handshake has an id to bind credentials to; a rejected handshake
   * leaves a visible `error` connection the admin can rotate keys on, rather
   * than a silent failure. The next attempt replaces it.
   *
   * An account that was connected before goes on with its old connection, so
   * that its emails, its history and its webhook address stay valid.
   */
  async function connect(
    ctx: IntegrationsServiceContext,
    rawInput: unknown,
  ): Promise<IntegrationConnectionDetail> {
    requirePermission(permissionOf(ctx))
    const input = connectIntegrationSchema.parse(rawInput)
    const provider = requireProvider(input.providerId)
    if (provider.authKind !== "api_key") throw new IntegrationOAuthNotSupportedError(provider.id)
    const config = asConfigRecord(provider.configSchema.parse(input.config))

    const created = await deps.store.create(
      ctx.workspaceId,
      {
        providerId: provider.id,
        displayName: input.displayName,
        status: "disconnected",
        authKind: provider.authKind,
        config,
      },
      ctx.actorId,
    )
    await dropFailedAttempts(ctx, provider.id)

    let result: IntegrationConnectHookResult
    try {
      result = await verify(
        provider,
        {
          workspaceId: ctx.workspaceId,
          connectionId: created.id,
          displayName: input.displayName,
          config,
          secret: input.apiKey,
        },
        input.webhookSecret,
      )
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      const errored = await deps.store.update(
        ctx.workspaceId,
        created.id,
        { status: "error", lastError: reason, lastErrorAt: now() },
        ctx.actorId,
      )
      await events.emit(
        createEvent({
          event: IntegrationEvents.Errored,
          workspaceId: ctx.workspaceId,
          actorId: ctx.actorId,
          entityType: "integration_connection",
          entityId: created.id,
          after: errored ?? created,
          correlationId: ctx.correlationId,
        }),
      )
      await deps.audit({
        workspaceId: ctx.workspaceId,
        actorId: ctx.actorId,
        action: "connect_failed",
        object: "integration_connection",
        recordId: created.id,
        after: { providerId: provider.id, status: "error", lastError: reason },
        correlationId: ctx.correlationId,
      })
      throw err
    }

    const values = {
      ...verifiedValues(config, result),
      displayName: result.displayName ?? input.displayName,
    }
    let connected: IntegrationConnectionRecord | null = null
    try {
      const earlier = await earlierConnectionOf(
        ctx,
        provider.id,
        created.id,
        result.externalAccountId,
      )
      // Its old secret must not meet the new settings, not even for a moment.
      if (earlier) await deps.credentials.delete(ctx.workspaceId, earlier.id, "api_key")
      connected = await save(ctx, earlier ?? created, values)
    } finally {
      if (connected?.id !== created.id) {
        await deps.store.softDelete(ctx.workspaceId, created.id, ctx.actorId)
      }
    }

    await deps.credentials.put(
      ctx.workspaceId,
      {
        connectionId: connected.id,
        kind: "api_key",
        secret: input.apiKey,
        ...hintFor(provider),
        scopes: result.scopes ?? input.scopes,
      },
      ctx.actorId,
    )
    if (input.webhookSecret !== undefined) {
      await deps.credentials.put(
        ctx.workspaceId,
        { connectionId: connected.id, kind: "webhook_secret", secret: input.webhookSecret },
        ctx.actorId,
      )
    }

    await events.emit(
      createEvent({
        event: IntegrationEvents.Connected,
        workspaceId: ctx.workspaceId,
        actorId: ctx.actorId,
        entityType: "integration_connection",
        entityId: connected.id,
        after: connected,
        correlationId: ctx.correlationId,
      }),
    )
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action: "connect",
      object: "integration_connection",
      recordId: connected.id,
      after: connected,
      correlationId: ctx.correlationId,
    })
    return detailOf(ctx.workspaceId, connected)
  }

  /**
   * Rename a connection or change its settings. New settings are verified
   * with the stored secret first, so a connection never shows "connected"
   * with settings that were never tried. Settings that decide where the
   * secret is sent need it again, through {@link rotateCredentials}.
   */
  async function updateConnection(
    ctx: IntegrationsServiceContext,
    id: string,
    rawPatch: unknown,
  ): Promise<IntegrationConnectionRecord> {
    requirePermission(permissionOf(ctx))
    const patch = updateIntegrationConnectionSchema.parse(rawPatch)
    const before = await loadConnection(ctx, id)
    const provider = requireProvider(before.providerId)
    const values: Record<string, unknown> = {}
    if (patch.displayName !== undefined) values.displayName = patch.displayName
    if (patch.config !== undefined) {
      const config = asConfigRecord(provider.configSchema.parse(patch.config))
      const secret = await deps.credentials.readSecret(ctx.workspaceId, before.id, "api_key")
      if (secret === null) {
        values.config = config
      } else {
        if (movesSecret(provider, asConfigRecord(before.config), config)) {
          throw new IntegrationSecretRequiredError(provider.secretLabel)
        }
        const result = await verify(provider, {
          workspaceId: ctx.workspaceId,
          connectionId: before.id,
          displayName: before.displayName,
          config,
          secret,
        })
        await takeAccount(ctx, before, result.externalAccountId)
        Object.assign(values, verifiedValues(config, result))
      }
    }
    const after = await save(ctx, before, values)
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action: "update",
      object: "integration_connection",
      recordId: id,
      before,
      after,
      correlationId: ctx.correlationId,
    })
    return after
  }

  /**
   * Rotate/reconnect: replace the API key, the webhook secret or both. A new
   * API key is re-verified through `provider.connect()` before it replaces
   * the old one, so a typo cannot leave the workspace disconnected silently.
   */
  async function rotateCredentials(
    ctx: IntegrationsServiceContext,
    id: string,
    rawInput: unknown,
  ): Promise<IntegrationConnectionDetail> {
    requirePermission(permissionOf(ctx))
    const input = rotateIntegrationCredentialsSchema.parse(rawInput)
    const before = await loadConnection(ctx, id)
    const provider = requireProvider(before.providerId)
    const values: Record<string, unknown> = {}

    if (input.apiKey !== undefined) {
      const config =
        input.config === undefined
          ? asConfigRecord(before.config)
          : asConfigRecord(provider.configSchema.parse(input.config))
      const result = await verify(
        provider,
        {
          workspaceId: ctx.workspaceId,
          connectionId: before.id,
          displayName: before.displayName,
          config,
          secret: input.apiKey,
        },
        input.webhookSecret,
      )
      await takeAccount(ctx, before, result.externalAccountId)
      await deps.credentials.put(
        ctx.workspaceId,
        {
          connectionId: before.id,
          kind: "api_key",
          secret: input.apiKey,
          ...hintFor(provider),
          ...(result.scopes ? { scopes: result.scopes } : {}),
        },
        ctx.actorId,
      )
      Object.assign(values, verifiedValues(config, result))
    } else if (
      (await deps.credentials.readSecret(ctx.workspaceId, before.id, "api_key")) === null
    ) {
      // A webhook secret alone would make a disconnected connection accept
      // deliveries again.
      throw new IntegrationSecretRequiredError(provider.secretLabel)
    }
    if (input.webhookSecret !== undefined) {
      await deps.credentials.put(
        ctx.workspaceId,
        { connectionId: before.id, kind: "webhook_secret", secret: input.webhookSecret },
        ctx.actorId,
      )
    }

    const after = await save(ctx, before, values)
    if (input.apiKey !== undefined) {
      await events.emit(
        createEvent({
          event: IntegrationEvents.Reconnected,
          workspaceId: ctx.workspaceId,
          actorId: ctx.actorId,
          entityType: "integration_connection",
          entityId: after.id,
          before,
          after,
          correlationId: ctx.correlationId,
        }),
      )
    }
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action: "rotate_credentials",
      object: "integration_connection",
      recordId: after.id,
      // Which slots were rotated — never the values.
      after: {
        rotated: [
          ...(input.apiKey === undefined ? [] : ["api_key"]),
          ...(input.webhookSecret === undefined ? [] : ["webhook_secret"]),
        ],
      },
      correlationId: ctx.correlationId,
    })
    return detailOf(ctx.workspaceId, after)
  }

  /**
   * Revoke: drop every stored credential, tell the provider if it is still
   * registered, and park the connection as `disconnected` so its history and
   * webhook event log survive.
   */
  async function disconnect(
    ctx: IntegrationsServiceContext,
    id: string,
  ): Promise<IntegrationConnectionRecord> {
    requirePermission(permissionOf(ctx))
    const before = await loadConnection(ctx, id)
    const provider = deps.providers.get(before.providerId)
    let note: string | null = null

    if (provider) {
      const secret = await deps.credentials.readSecret(ctx.workspaceId, before.id, "api_key")
      try {
        await provider.disconnect({
          workspaceId: ctx.workspaceId,
          connectionId: before.id,
          config: asConfigRecord(before.config),
          secret,
        })
      } catch (err) {
        // Best effort: a provider that cannot be reached must not block
        // revocation of the local credential.
        note = reasonOf(err, secret)
      }
    }

    await deps.credentials.deleteAll(ctx.workspaceId, before.id)
    const after = await deps.store.update(
      ctx.workspaceId,
      before.id,
      {
        status: "disconnected",
        disconnectedAt: now(),
        lastError: note,
        lastErrorAt: note === null ? null : now(),
      },
      ctx.actorId,
    )
    if (!after) throw new IntegrationConnectionNotFoundError(id)

    await events.emit(
      createEvent({
        event: IntegrationEvents.Disconnected,
        workspaceId: ctx.workspaceId,
        actorId: ctx.actorId,
        entityType: "integration_connection",
        entityId: after.id,
        before,
        after,
        correlationId: ctx.correlationId,
      }),
    )
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action: "disconnect",
      object: "integration_connection",
      recordId: after.id,
      before,
      after,
      correlationId: ctx.correlationId,
    })
    return after
  }

  /** Probe the provider and record the result on the connection. */
  async function checkHealth(
    ctx: IntegrationsServiceContext,
    id: string,
  ): Promise<IntegrationConnectionRecord> {
    requirePermission(permissionOf(ctx))
    const before = await loadConnection(ctx, id)
    const provider = requireProvider(before.providerId)
    const secret = await deps.credentials.readSecret(ctx.workspaceId, before.id, "api_key")
    // Disconnected, or never connected. There is nothing to check, and the
    // answer must not turn "disconnected" into "error".
    if (secret === null) throw new IntegrationSecretRequiredError(provider.secretLabel)

    let status: "connected" | "error" = "connected"
    let message: string | null = null
    try {
      const health = await provider.healthCheck({
        workspaceId: ctx.workspaceId,
        connectionId: before.id,
        config: asConfigRecord(before.config),
        secret,
      })
      status = health.status === "connected" ? "connected" : "error"
      message = health.message ? redactIntegrationSecrets(health.message, secret) : null
    } catch (err) {
      status = "error"
      message = connectReasonOf(provider, err, secret)
    }

    const checkedAt = now()
    const after = await deps.store.update(
      ctx.workspaceId,
      before.id,
      {
        status,
        lastHealthCheckAt: checkedAt,
        lastHealthStatus: status,
        lastError: status === "error" ? message : null,
        lastErrorAt: status === "error" ? checkedAt : null,
      },
      ctx.actorId,
    )
    if (!after) throw new IntegrationConnectionNotFoundError(id)

    await events.emit(
      createEvent({
        event: status === "error" ? IntegrationEvents.Errored : IntegrationEvents.HealthChecked,
        workspaceId: ctx.workspaceId,
        actorId: ctx.actorId,
        entityType: "integration_connection",
        entityId: after.id,
        before,
        after,
        correlationId: ctx.correlationId,
      }),
    )
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action: "health_check",
      object: "integration_connection",
      recordId: after.id,
      after: { status, message },
      correlationId: ctx.correlationId,
    })
    return after
  }

  /**
   * Inbound webhook ingestion — the unauthenticated ingress.
   *
   * Order is the security contract and must not be rearranged:
   *   1. resolve the connection (an unknown id fails as UNAUTHORIZED, not
   *      NOT_FOUND, so the endpoint is not a connection-id oracle);
   *   2. load the connection's `webhook_secret` and verify the HMAC in
   *      constant time — a missing secret fails the same way as a bad one;
   *   3. only then parse, deduplicate on the provider event id and dispatch.
   *
   * Deduplication is retry-aware: a delivery already `processed` or
   * `ignored` short-circuits, while a `failed` one is dispatched again so
   * provider retries can recover. One still in `received` is either being
   * handled right now or was cut off by a crash. Answering "done" would make
   * the provider stop, and the message would be lost, so it is told to come
   * back, and after a while the delivery is dispatched again.
   */
  async function ingestWebhook(
    request: IntegrationWebhookIngestRequest,
  ): Promise<IntegrationWebhookIngestResult> {
    const connection = await deps.store.findForWebhook(request.connectionId)
    if (!connection) throw new IntegrationSignatureError()

    const provider = deps.providers.get(connection.providerId)
    if (!provider?.webhook) {
      throw new IntegrationWebhookNotSupportedError(connection.providerId)
    }
    const spec = provider.webhook

    const secret = await deps.credentials.readSecret(
      connection.workspaceId,
      connection.id,
      "webhook_secret",
    )
    if (!secret) throw new IntegrationSignatureError()

    requireIntegrationWebhookAuthentic(spec, {
      secret,
      headers: request.headers,
      rawBody: request.rawBody,
      now: now(),
    })

    const payload = toStorable(safeJsonParse(request.rawBody))
    const providerEventId =
      spec.extractEventId?.(payload, request.headers) ??
      headerValue(request.headers, spec.scheme === "svix" ? "svix-id" : spec.eventIdHeader) ??
      bodyFingerprint(request.rawBody)
    const eventType = spec.extractEventType?.(payload, request.headers) ?? null

    const existing = await deps.webhooks.find(
      connection.workspaceId,
      connection.id,
      providerEventId,
    )
    if (existing?.status === "received" && existing.receivedAt instanceof Date) {
      const waiting = now().getTime() - existing.receivedAt.getTime()
      if (waiting < WEBHOOK_PROCESSING_LIMIT_MS) throw new IntegrationWebhookBusyError()
    } else if (existing && existing.status !== "failed") {
      return {
        status: "duplicate",
        connectionId: connection.id,
        providerId: connection.providerId,
        providerEventId,
        eventType,
      }
    }

    const recorded =
      existing ??
      (await deps.webhooks.record(connection.workspaceId, {
        connectionId: connection.id,
        providerId: connection.providerId,
        providerEventId,
        eventType,
        payload,
      }))

    await events.emit(
      createEvent({
        event: IntegrationEvents.WebhookReceived,
        workspaceId: connection.workspaceId,
        actorType: "integration",
        entityType: "integration_webhook_event",
        entityId: recorded.id,
        after: { connectionId: connection.id, providerId: connection.providerId, eventType },
        correlationId: request.correlationId,
      }),
    )

    try {
      const outcome = await spec.handle({
        workspaceId: connection.workspaceId,
        connectionId: connection.id,
        providerId: connection.providerId,
        config: asConfigRecord(connection.config),
        providerEventId,
        eventType,
        headers: request.headers,
        rawBody: request.rawBody,
        payload,
        readSecret: () =>
          deps.credentials.readSecret(connection.workspaceId, connection.id, "api_key"),
      })
      await deps.webhooks.mark(connection.workspaceId, recorded.id, outcome.status, {
        eventType: outcome.eventType ?? eventType,
        error: null,
      })
      return {
        status: outcome.status,
        connectionId: connection.id,
        providerId: connection.providerId,
        providerEventId,
        eventType: outcome.eventType ?? eventType,
      }
    } catch (err) {
      // Error path only: also decrypt the API key so a handler that echoed it
      // into its message cannot write it to `error`, the audit row or a log.
      const apiKey = await deps.credentials
        .readSecret(connection.workspaceId, connection.id, "api_key")
        .catch(() => null)
      const reason = reasonOf(err, secret, apiKey)
      await deps.webhooks.mark(connection.workspaceId, recorded.id, "failed", { error: reason })
      await deps.audit({
        workspaceId: connection.workspaceId,
        actorId: null,
        action: "webhook_failed",
        object: "integration_webhook_event",
        recordId: recorded.id,
        after: { connectionId: connection.id, providerEventId, error: reason },
        correlationId: request.correlationId,
        source: "integration",
      })
      throw new IntegrationWebhookHandlerError(reason)
    }
  }

  return {
    listProviders,
    getChannels,
    listConnections,
    getConnection,
    connect,
    updateConnection,
    rotateCredentials,
    disconnect,
    checkHealth,
    ingestWebhook,
  }
}

export type IntegrationsService = ReturnType<typeof createIntegrationsService>
