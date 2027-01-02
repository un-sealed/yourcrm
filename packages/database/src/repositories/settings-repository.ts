import {
  and,
  desc,
  eq,
  ilike,
  isNotNull,
  isNull,
  lt,
  or,
  sql,
  type AnyColumn,
  type SQL,
} from "drizzle-orm"
import type { Database } from "../client"
import { publicApiKeys } from "../schema/api-webhooks"
import { memberships, users, workspaces } from "../schema/core"
import { workspaceInvites } from "../schema/settings"
import { keyset } from "./keyset"

/**
 * Workspace profile, member and invitation persistence (specs 40 + 41, P0).
 *
 * Three rules this file follows deliberately:
 *
 *  1. **The workspace profile is the `workspaces` row.** There is no
 *     `workspace_settings` table to keep in sync — `0320_settings.sql` added
 *     the missing columns (date format, branding) to the row that already
 *     held name/timezone/currency.
 *  2. **`memberships.role` stays the authoritative role.** Member management
 *     writes that column; it does not introduce a second role store. All the
 *     escalation rules that decide *whether* a write is allowed live in the
 *     domain layer (`@unsealed-crm/crm` settings/roles.ts), never here.
 *  3. **Invites store a hash.** `createInvite` takes an already-hashed token;
 *     this layer has no way to reconstruct the raw one, so it cannot leak it.
 *
 * Deactivation is `memberships.deleted_at` (soft delete, restorable), so a
 * deactivated member keeps their audit trail, teams and record ownership.
 * What they could still use without signing in does not come back: the API
 * keys they made and the invitations they sent end in the same transaction.
 */

export type SettingsListOptions = {
  limit?: number
  cursor?: string | null
}

export type SettingsPage<T> = {
  data: T[]
  pagination: { nextCursor: string | null; limit: number }
}

const DEFAULT_LIMIT = 25
const MAX_LIMIT = 200

export function clampSettingsLimit(limit?: number): number {
  return Math.min(Math.max(limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT)
}

/**
 * Keyset cursor over `(created_at DESC, id DESC)` — the pair every list in
 * this module orders by. Encoded as `<iso>|<uuid>`. Only the id decides where
 * the next page starts (see `keyset.ts`): the time is cut to milliseconds and
 * would skip rows written in the same transaction.
 */
export function encodeSettingsCursor(createdAt: Date, id: string): string {
  return `${createdAt.toISOString()}|${id}`
}

export type SettingsCursor = { createdAt: Date; id: string }

export function decodeSettingsCursor(cursor?: string | null): SettingsCursor | null {
  if (!cursor) return null
  const at = cursor.indexOf("|")
  if (at < 0) throw new Error("settings: cursor is not a valid cursor token")
  const createdAt = new Date(cursor.slice(0, at))
  const id = cursor.slice(at + 1)
  if (Number.isNaN(createdAt.getTime()) || id.length === 0) {
    throw new Error("settings: cursor is not a valid cursor token")
  }
  return { createdAt, id }
}

/** Rows after the cursor in `created_at DESC, id DESC`. */
export function settingsKeysetCondition(
  createdAtColumn: AnyColumn,
  idColumn: AnyColumn,
  cursor: SettingsCursor,
  within: SQL,
): SQL | undefined {
  return keyset({
    by: [createdAtColumn],
    id: idColumn,
    order: "desc",
    cursor: cursor.id,
    within,
  }).after
}

export function paginateSettingsRows<T extends { createdAt: string; id: string }>(
  rows: T[],
  limit: number,
): SettingsPage<T> {
  const hasMore = rows.length > limit
  const data = hasMore ? rows.slice(0, limit) : rows
  const last = data[data.length - 1]
  return {
    data,
    pagination: {
      nextCursor: hasMore && last ? encodeSettingsCursor(new Date(last.createdAt), last.id) : null,
      limit,
    },
  }
}

export type WorkspaceProfileRow = {
  id: string
  name: string
  slug: string
  timezone: string
  currency: string
  dateFormat: string
  logoUrl: string | null
  brandColor: string | null
  supportEmail: string | null
  recordVisibility: "own" | "workspace"
  updatedAt: string
}

export type WorkspaceProfilePatch = {
  name?: string
  timezone?: string
  currency?: string
  dateFormat?: string
  logoUrl?: string | null
  brandColor?: string | null
  supportEmail?: string | null
  recordVisibility?: "own" | "workspace"
}

export type WorkspaceMemberRow = {
  membershipId: string
  userId: string
  email: string
  name: string | null
  role: string
  active: boolean
  joinedAt: string
  createdAt: string
  id: string
  lastLoginAt: string | null
}

export type WorkspaceMemberFilter = SettingsListOptions & {
  query?: string
  role?: string
  status?: "active" | "inactive"
}

export type WorkspaceInviteRow = {
  id: string
  workspaceId: string
  email: string
  role: string
  expiresAt: string
  acceptedAt: string | null
  revokedAt: string | null
  invitedBy: string | null
  /** When our email carried the current link; null = it was handed out to be copied. */
  emailedAt: string | null
  createdAt: string
}

/**
 * A change that would leave the workspace without an owner. Checked here, in
 * the transaction that makes the change: two owners who demote each other at
 * the same moment both pass any check made before it.
 */
export class LastWorkspaceOwnerError extends Error {
  readonly code = "LAST_OWNER"
  constructor() {
    super("settings: a workspace needs at least one active owner")
    this.name = "LastWorkspaceOwnerError"
  }
}

export type ChangedMemberRow = {
  member: WorkspaceMemberRow
  revokedInvites: WorkspaceInviteRow[]
}

export type DeactivatedMemberRow = ChangedMemberRow & { revokedApiKeys: number }

export type CreateWorkspaceInviteInput = {
  email: string
  role: string
  /** Already hashed by the caller — the raw token never reaches this layer. */
  tokenHash: string
  expiresAt: Date
  invitedBy?: string | null
  emailedAt?: Date | null
}

function iso(value: Date | string | null): string | null {
  if (value === null) return null
  return value instanceof Date ? value.toISOString() : value
}

function isoRequired(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : value
}

export function normalizeInviteEmail(email: string): string {
  const trimmed = email.trim().toLowerCase()
  if (trimmed.length === 0) throw new Error("settings: invite email must not be empty")
  if (trimmed.length > 320) throw new Error("settings: invite email must be at most 320 chars")
  return trimmed
}

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0]

/** Hold the workspace's active owners still, and refuse if `membershipId` is the only one. */
async function requireAnotherOwner(
  tx: Transaction,
  workspaceId: string,
  membershipId: string,
): Promise<void> {
  const owners = await tx
    .select({ id: memberships.id })
    .from(memberships)
    .where(
      and(
        eq(memberships.workspaceId, workspaceId),
        eq(memberships.role, "owner"),
        isNull(memberships.deletedAt),
      ),
    )
    // One order for everybody, so that two changes wait instead of deadlocking.
    .orderBy(memberships.id)
    .for("update")
  if (owners.some((o) => o.id === membershipId) && owners.length === 1) {
    throw new LastWorkspaceOwnerError()
  }
}

/** Withdraw what somebody sent: all of it, or only the invitations for one role. */
async function revokeInvitesFrom(
  tx: Transaction,
  workspaceId: string,
  userId: string,
  actorId: string | undefined,
  now: Date,
  forRole?: string,
): Promise<WorkspaceInviteRow[]> {
  const rows = await tx
    .update(workspaceInvites)
    .set({ revokedAt: now, revokedBy: actorId ?? null, updatedAt: now })
    .where(
      and(
        eq(workspaceInvites.workspaceId, workspaceId),
        eq(workspaceInvites.invitedBy, userId),
        forRole === undefined ? undefined : eq(workspaceInvites.role, forRole),
        isNull(workspaceInvites.acceptedAt),
        isNull(workspaceInvites.revokedAt),
        isNull(workspaceInvites.deletedAt),
      ),
    )
    .returning()
  return rows.map(toInviteRow)
}

export function createWorkspaceSettingsRepository() {
  return {
    // --- workspace profile ---------------------------------------------------

    async getWorkspace(db: Database, workspaceId: string): Promise<WorkspaceProfileRow | null> {
      const rows = await db
        .select()
        .from(workspaces)
        .where(and(eq(workspaces.id, workspaceId), isNull(workspaces.deletedAt)))
        .limit(1)
      const row = rows[0]
      if (!row) return null
      return {
        id: row.id,
        name: row.name,
        slug: row.slug,
        timezone: row.timezone,
        currency: row.currency,
        dateFormat: row.dateFormat,
        logoUrl: row.logoUrl,
        brandColor: row.brandColor,
        supportEmail: row.supportEmail,
        recordVisibility: row.recordVisibility === "workspace" ? "workspace" : "own",
        updatedAt: isoRequired(row.updatedAt),
      }
    },

    async updateWorkspace(
      db: Database,
      workspaceId: string,
      patch: WorkspaceProfilePatch,
      actorId?: string,
    ): Promise<WorkspaceProfileRow | null> {
      const values: Record<string, unknown> = { updatedAt: new Date() }
      if (patch.name !== undefined) values.name = patch.name
      if (patch.timezone !== undefined) values.timezone = patch.timezone
      if (patch.currency !== undefined) values.currency = patch.currency
      if (patch.dateFormat !== undefined) values.dateFormat = patch.dateFormat
      if (patch.logoUrl !== undefined) values.logoUrl = patch.logoUrl
      if (patch.brandColor !== undefined) values.brandColor = patch.brandColor
      if (patch.supportEmail !== undefined) values.supportEmail = patch.supportEmail
      if (patch.recordVisibility !== undefined) values.recordVisibility = patch.recordVisibility
      if (actorId !== undefined) values.updatedBy = actorId
      await db
        .update(workspaces)
        .set(values)
        .where(and(eq(workspaces.id, workspaceId), isNull(workspaces.deletedAt)))
      return this.getWorkspace(db, workspaceId)
    },

    // --- members -------------------------------------------------------------

    async listMembers(
      db: Database,
      workspaceId: string,
      opts: WorkspaceMemberFilter = {},
    ): Promise<SettingsPage<WorkspaceMemberRow>> {
      const limit = clampSettingsLimit(opts.limit)
      const inWorkspace = eq(memberships.workspaceId, workspaceId)
      const conditions: (SQL | undefined)[] = [inWorkspace]
      if (opts.status === "active") conditions.push(isNull(memberships.deletedAt))
      if (opts.status === "inactive") conditions.push(isNotNull(memberships.deletedAt))
      if (opts.role) conditions.push(eq(memberships.role, opts.role))
      if (opts.query) {
        const q = `%${opts.query.trim()}%`
        const match = or(ilike(users.email, q), ilike(users.name, q))
        if (match) conditions.push(match)
      }
      const cursor = decodeSettingsCursor(opts.cursor)
      if (cursor) {
        conditions.push(
          settingsKeysetCondition(memberships.createdAt, memberships.id, cursor, inWorkspace),
        )
      }
      const rows = await db
        .select({
          membershipId: memberships.id,
          userId: users.id,
          email: users.email,
          name: users.name,
          role: memberships.role,
          deletedAt: memberships.deletedAt,
          createdAt: memberships.createdAt,
          lastLoginAt: users.lastLoginAt,
        })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(and(...conditions))
        .orderBy(desc(memberships.createdAt), desc(memberships.id))
        .limit(limit + 1)
      return paginateSettingsRows(rows.map(toMemberRow), limit)
    },

    async findMember(
      db: Database,
      workspaceId: string,
      membershipId: string,
    ): Promise<WorkspaceMemberRow | null> {
      const rows = await db
        .select({
          membershipId: memberships.id,
          userId: users.id,
          email: users.email,
          name: users.name,
          role: memberships.role,
          deletedAt: memberships.deletedAt,
          createdAt: memberships.createdAt,
          lastLoginAt: users.lastLoginAt,
        })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(and(eq(memberships.id, membershipId), eq(memberships.workspaceId, workspaceId)))
        .limit(1)
      const row = rows[0]
      return row ? toMemberRow(row) : null
    },

    /** Live owners only — the "last owner" guard counts this, never a cache. */
    async countActiveOwners(db: Database, workspaceId: string): Promise<number> {
      const rows = await db
        .select({ value: sql<number>`count(*)` })
        .from(memberships)
        .where(
          and(
            eq(memberships.workspaceId, workspaceId),
            eq(memberships.role, "owner"),
            isNull(memberships.deletedAt),
          ),
        )
      return Number(rows[0]?.value ?? 0)
    },

    async updateMemberRole(
      db: Database,
      workspaceId: string,
      membershipId: string,
      role: string,
      actorId?: string,
    ): Promise<ChangedMemberRow | null> {
      const revokedInvites = await db.transaction(async (tx) => {
        if (role !== "owner") await requireAnotherOwner(tx, workspaceId, membershipId)
        const now = new Date()
        const changed = await tx
          .update(memberships)
          .set({
            role,
            updatedAt: now,
            ...(actorId === undefined ? {} : { updatedBy: actorId }),
          })
          .where(
            and(
              eq(memberships.id, membershipId),
              eq(memberships.workspaceId, workspaceId),
              isNull(memberships.deletedAt),
            ),
          )
          .returning({ userId: memberships.userId })
        // An invitation is only as good as the rights of whoever sent it: an admin
        // makes nobody an owner, and everybody below invites nobody.
        if (!changed[0] || role === "owner") return []
        const tooHigh = role === "admin" ? "owner" : undefined
        return revokeInvitesFrom(tx, workspaceId, changed[0].userId, actorId, now, tooHigh)
      })
      const member = await this.findMember(db, workspaceId, membershipId)
      return member ? { member, revokedInvites } : null
    },

    /**
     * End a membership: by an admin, or by the person leaving. The API keys
     * they made are revoked for good rather than paused, so a key that leaked
     * together with the reason for the deactivation does not come back to life
     * when the person does.
     */
    async deactivateMember(
      db: Database,
      workspaceId: string,
      membershipId: string,
      actorId?: string,
    ): Promise<DeactivatedMemberRow | null> {
      const ended = await db.transaction(async (tx) => {
        await requireAnotherOwner(tx, workspaceId, membershipId)
        const now = new Date()
        const changed = await tx
          .update(memberships)
          .set({
            deletedAt: now,
            updatedAt: now,
            ...(actorId === undefined ? {} : { updatedBy: actorId }),
          })
          .where(
            and(
              eq(memberships.id, membershipId),
              eq(memberships.workspaceId, workspaceId),
              isNull(memberships.deletedAt),
            ),
          )
          .returning({ userId: memberships.userId })
        if (!changed[0]) return null
        const { userId } = changed[0]
        const keys = await tx
          .update(publicApiKeys)
          .set({ revokedAt: now, updatedAt: now })
          .where(
            and(
              eq(publicApiKeys.workspaceId, workspaceId),
              eq(publicApiKeys.createdBy, userId),
              isNull(publicApiKeys.revokedAt),
              isNull(publicApiKeys.deletedAt),
            ),
          )
          .returning({ id: publicApiKeys.id })
        return {
          revokedApiKeys: keys.length,
          revokedInvites: await revokeInvitesFrom(tx, workspaceId, userId, actorId, now),
        }
      })
      if (!ended) return null
      const member = await this.findMember(db, workspaceId, membershipId)
      return member ? { member, ...ended } : null
    },

    async reactivateMember(
      db: Database,
      workspaceId: string,
      membershipId: string,
      actorId?: string,
    ): Promise<WorkspaceMemberRow | null> {
      await db
        .update(memberships)
        .set({
          deletedAt: null,
          updatedAt: new Date(),
          ...(actorId === undefined ? {} : { updatedBy: actorId }),
        })
        .where(and(eq(memberships.id, membershipId), eq(memberships.workspaceId, workspaceId)))
      return this.findMember(db, workspaceId, membershipId)
    },

    /** The active membership of a person, for what they do to their own. */
    async findActiveMemberByUser(
      db: Database,
      workspaceId: string,
      userId: string,
    ): Promise<WorkspaceMemberRow | null> {
      const rows = await db
        .select({ id: memberships.id })
        .from(memberships)
        .where(
          and(
            eq(memberships.workspaceId, workspaceId),
            eq(memberships.userId, userId),
            isNull(memberships.deletedAt),
          ),
        )
        .limit(1)
      return rows[0] ? this.findMember(db, workspaceId, rows[0].id) : null
    },

    /** Is somebody with this address an active member already? */
    async isActiveMemberEmail(db: Database, workspaceId: string, email: string): Promise<boolean> {
      const rows = await db
        .select({ id: memberships.id })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(
          and(
            eq(memberships.workspaceId, workspaceId),
            isNull(memberships.deletedAt),
            eq(users.email, normalizeInviteEmail(email)),
          ),
        )
        .limit(1)
      return rows.length > 0
    },

    // --- invitations ---------------------------------------------------------

    async listInvites(
      db: Database,
      workspaceId: string,
      opts: SettingsListOptions & { state?: "pending" | "all" } = {},
    ): Promise<SettingsPage<WorkspaceInviteRow>> {
      const limit = clampSettingsLimit(opts.limit)
      const inWorkspace = eq(workspaceInvites.workspaceId, workspaceId)
      const conditions: (SQL | undefined)[] = [inWorkspace, isNull(workspaceInvites.deletedAt)]
      if (opts.state !== "all") {
        conditions.push(isNull(workspaceInvites.acceptedAt), isNull(workspaceInvites.revokedAt))
      }
      const cursor = decodeSettingsCursor(opts.cursor)
      if (cursor) {
        conditions.push(
          settingsKeysetCondition(
            workspaceInvites.createdAt,
            workspaceInvites.id,
            cursor,
            inWorkspace,
          ),
        )
      }
      const rows = await db
        .select()
        .from(workspaceInvites)
        .where(and(...conditions))
        .orderBy(desc(workspaceInvites.createdAt), desc(workspaceInvites.id))
        .limit(limit + 1)
      return paginateSettingsRows(rows.map(toInviteRow), limit)
    },

    async findInvite(
      db: Database,
      workspaceId: string,
      id: string,
    ): Promise<WorkspaceInviteRow | null> {
      const rows = await db
        .select()
        .from(workspaceInvites)
        .where(
          and(
            eq(workspaceInvites.id, id),
            eq(workspaceInvites.workspaceId, workspaceId),
            isNull(workspaceInvites.deletedAt),
          ),
        )
        .limit(1)
      const row = rows[0]
      return row ? toInviteRow(row) : null
    },

    async findPendingInviteByEmail(
      db: Database,
      workspaceId: string,
      email: string,
    ): Promise<WorkspaceInviteRow | null> {
      const rows = await db
        .select()
        .from(workspaceInvites)
        .where(
          and(
            eq(workspaceInvites.workspaceId, workspaceId),
            eq(workspaceInvites.email, normalizeInviteEmail(email)),
            isNull(workspaceInvites.acceptedAt),
            isNull(workspaceInvites.revokedAt),
            isNull(workspaceInvites.deletedAt),
          ),
        )
        .limit(1)
      const row = rows[0]
      return row ? toInviteRow(row) : null
    },

    async createInvite(
      db: Database,
      workspaceId: string,
      input: CreateWorkspaceInviteInput,
      actorId?: string,
    ): Promise<WorkspaceInviteRow> {
      const rows = await db
        .insert(workspaceInvites)
        .values({
          workspaceId,
          email: normalizeInviteEmail(input.email),
          role: input.role,
          tokenHash: input.tokenHash,
          expiresAt: input.expiresAt,
          invitedBy: input.invitedBy ?? actorId ?? null,
          emailedAt: input.emailedAt ?? null,
          ...(actorId === undefined ? {} : { createdBy: actorId, updatedBy: actorId }),
        })
        .returning()
      const row = rows[0]
      if (!row) throw new Error("settings.createInvite: insert returned no rows")
      return toInviteRow(row)
    },

    /**
     * Resend: rotate the hash and the expiry so the old link dies at once.
     * Whoever resends answers for the invitation from now on.
     */
    async rotateInviteToken(
      db: Database,
      workspaceId: string,
      id: string,
      tokenHash: string,
      expiresAt: Date,
      actorId?: string,
      emailedAt: Date | null = null,
    ): Promise<WorkspaceInviteRow | null> {
      const rows = await db
        .update(workspaceInvites)
        .set({
          tokenHash,
          expiresAt,
          emailedAt,
          updatedAt: new Date(),
          ...(actorId === undefined ? {} : { updatedBy: actorId, invitedBy: actorId }),
        })
        .where(
          and(
            eq(workspaceInvites.id, id),
            eq(workspaceInvites.workspaceId, workspaceId),
            isNull(workspaceInvites.acceptedAt),
            isNull(workspaceInvites.revokedAt),
            isNull(workspaceInvites.deletedAt),
          ),
        )
        .returning()
      const row = rows[0]
      return row ? toInviteRow(row) : null
    },

    /**
     * The email did not go out and the admin gets the link instead. From now
     * on, opening it no longer proves who reads the mailbox.
     */
    async markInviteNotEmailed(
      db: Database,
      workspaceId: string,
      id: string,
      tokenHash: string,
    ): Promise<void> {
      await db
        .update(workspaceInvites)
        .set({ emailedAt: null, updatedAt: new Date() })
        .where(
          and(
            eq(workspaceInvites.id, id),
            eq(workspaceInvites.workspaceId, workspaceId),
            eq(workspaceInvites.tokenHash, tokenHash),
          ),
        )
    },

    async revokeInvite(
      db: Database,
      workspaceId: string,
      id: string,
      actorId?: string,
    ): Promise<WorkspaceInviteRow | null> {
      const rows = await db
        .update(workspaceInvites)
        .set({
          revokedAt: new Date(),
          revokedBy: actorId ?? null,
          updatedAt: new Date(),
          ...(actorId === undefined ? {} : { updatedBy: actorId }),
        })
        .where(
          and(
            eq(workspaceInvites.id, id),
            eq(workspaceInvites.workspaceId, workspaceId),
            isNull(workspaceInvites.acceptedAt),
            isNull(workspaceInvites.revokedAt),
            isNull(workspaceInvites.deletedAt),
          ),
        )
        .returning()
      const row = rows[0]
      return row ? toInviteRow(row) : null
    },

    /** Housekeeping seam: expired invites are dead links, not credentials. */
    async expiredInviteCount(db: Database, workspaceId: string, now: Date): Promise<number> {
      const rows = await db
        .select({ value: sql<number>`count(*)` })
        .from(workspaceInvites)
        .where(
          and(
            eq(workspaceInvites.workspaceId, workspaceId),
            isNull(workspaceInvites.acceptedAt),
            isNull(workspaceInvites.revokedAt),
            isNull(workspaceInvites.deletedAt),
            lt(workspaceInvites.expiresAt, now),
          ),
        )
      return Number(rows[0]?.value ?? 0)
    },
  }
}

type RawMemberRow = {
  membershipId: string
  userId: string
  email: string
  name: string | null
  role: string
  deletedAt: Date | string | null
  createdAt: Date | string
  lastLoginAt: Date | string | null
}

function toMemberRow(row: RawMemberRow): WorkspaceMemberRow {
  const createdAt = isoRequired(row.createdAt)
  return {
    membershipId: row.membershipId,
    // `id` mirrors `membershipId` so the shared cursor helper can page this
    // projection like every other list in the module.
    id: row.membershipId,
    userId: row.userId,
    email: row.email,
    name: row.name,
    role: row.role,
    active: row.deletedAt === null,
    joinedAt: createdAt,
    createdAt,
    lastLoginAt: iso(row.lastLoginAt),
  }
}

type RawInviteRow = {
  id: string
  workspaceId: string
  email: string
  role: string
  expiresAt: Date | string
  acceptedAt: Date | string | null
  revokedAt: Date | string | null
  invitedBy: string | null
  emailedAt: Date | string | null
  createdAt: Date | string
}

/** Projection WITHOUT `tokenHash`: the secret never leaves this module. */
function toInviteRow(row: RawInviteRow): WorkspaceInviteRow {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    email: row.email,
    role: row.role,
    expiresAt: isoRequired(row.expiresAt),
    acceptedAt: iso(row.acceptedAt),
    revokedAt: iso(row.revokedAt),
    invitedBy: row.invitedBy,
    emailedAt: iso(row.emailedAt),
    createdAt: isoRequired(row.createdAt),
  }
}

export type WorkspaceSettingsRepository = ReturnType<typeof createWorkspaceSettingsRepository>
