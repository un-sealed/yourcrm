import { and, count, desc, eq, gt, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm"
import {
  bigint,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core"
import type { Database } from "../client"
import {
  credentials,
  insertSession,
  revokeUserSessions,
  sessions,
  upsertCredential,
  type AuthDb,
} from "./auth"
import { memberships, users, workspaces } from "./core"
import { workspaceInvites } from "./settings"
import { auditEvents } from "./system"

/**
 * What an account needs beyond signing in (0460_accounts.sql): single-use
 * links, two-step sign-in, invitations being accepted, the person's sessions
 * and workspaces.
 *
 * Every step that may happen only once is one conditional UPDATE, so of two
 * requests at the same moment exactly one wins. Who may do what is decided in
 * `@unsealed-crm/auth`; `apps/api` adapts these functions to its `AuthStore`.
 */

export const ACCOUNT_TOKEN_PURPOSES = [
  "password_reset",
  "email_verify",
  "email_change",
  "sign_in",
] as const

export type AccountTokenPurpose = (typeof ACCOUNT_TOKEN_PURPOSES)[number]

export const accountTokens = pgTable(
  "account_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    purpose: varchar("purpose", { length: 32 }).$type<AccountTokenPurpose>().notNull(),
    /** SHA-256 hex over the purpose and the token. The token itself is never stored. */
    tokenHash: varchar("token_hash", { length: 64 }).notNull(),
    /** The address the link was sent to; for a change of address, the new one. */
    email: varchar("email", { length: 320 }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    /** A newer link was made, or something happened that makes this one unsafe. */
    replacedAt: timestamp("replaced_at", { withTimezone: true }),
    attempts: integer("attempts").notNull().default(0),
  },
  (t) => [
    uniqueIndex("account_tokens_hash_uidx").on(t.tokenHash),
    uniqueIndex("account_tokens_open_uidx")
      .on(t.userId, t.purpose)
      .where(sql`${t.usedAt} IS NULL AND ${t.replacedAt} IS NULL AND ${t.purpose} <> 'sign_in'`),
    index("account_tokens_user_idx").on(t.userId),
    index("account_tokens_expires_idx").on(t.expiresAt),
    check(
      "account_tokens_purpose_chk",
      sql`${t.purpose} IN ('password_reset', 'email_verify', 'email_change', 'sign_in')`,
    ),
  ],
)

export type AccountTokenRow = typeof accountTokens.$inferSelect

export const userTwoStep = pgTable("user_two_step", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  /** Encrypted by `@unsealed-crm/auth` (secret-box.ts) and bound to this user. */
  sealedSecret: text("sealed_secret").notNull(),
  /** Null until a first code proved that the authenticator app has the secret. */
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  /** The 30-second step of the last accepted code: a code works once. */
  lastUsedStep: bigint("last_used_step", { mode: "number" }),
})

export type UserTwoStepRow = typeof userTwoStep.$inferSelect

export const userRecoveryCodes = pgTable(
  "user_recovery_codes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    codeHash: varchar("code_hash", { length: 64 }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("user_recovery_codes_uidx").on(t.userId, t.codeHash)],
)

// --- single-use links ------------------------------------------------------

/** Old links stay for a week, so that opening one still says what happened to it. */
const KEEP_EXPIRED_TOKENS_MS = 7 * 24 * 60 * 60 * 1000

/**
 * Create a link. The person's older link for the same purpose stops working.
 * With `passwordHash`, false when that is not their password any more.
 */
export async function issueAccountToken(
  db: Database,
  {
    passwordHash,
    ...input
  }: {
    userId: string
    purpose: AccountTokenPurpose
    email: string
    tokenHash: string
    expiresAt: Date
    /** The password that was checked before, see `insertProvenSession()`. */
    passwordHash?: string
  },
  now = new Date(),
): Promise<boolean> {
  return allOrNothing(db, async (tx) => {
    // A second request at the same moment waits here, then replaces this link.
    await tx.select({ id: users.id }).from(users).where(eq(users.id, input.userId)).for("update")
    if (passwordHash !== undefined && (await holdPassword(tx, input.userId)) !== passwordHash) {
      throw new NotApplied()
    }
    await tx
      .delete(accountTokens)
      .where(
        and(
          eq(accountTokens.userId, input.userId),
          lt(accountTokens.expiresAt, new Date(now.getTime() - KEEP_EXPIRED_TOKENS_MS)),
        ),
      )
    if (input.purpose !== "sign_in") {
      await closeAccountTokens(tx, input.userId, input.purpose, now)
    }
    await tx.insert(accountTokens).values({ ...input, createdAt: now })
  })
}

export async function findAccountToken(
  db: AuthDb,
  tokenHash: string,
): Promise<AccountTokenRow | null> {
  const rows = await db
    .select()
    .from(accountTokens)
    .where(eq(accountTokens.tokenHash, tokenHash))
    .limit(1)
  return rows[0] ?? null
}

/** The open link for a purpose, such as the address change that waits for an answer. */
export async function findOpenAccountToken(
  db: AuthDb,
  userId: string,
  purpose: AccountTokenPurpose,
  now = new Date(),
): Promise<AccountTokenRow | null> {
  const rows = await db
    .select()
    .from(accountTokens)
    .where(
      and(
        eq(accountTokens.userId, userId),
        eq(accountTokens.purpose, purpose),
        isNull(accountTokens.usedAt),
        isNull(accountTokens.replacedAt),
        gt(accountTokens.expiresAt, now),
      ),
    )
    .limit(1)
  return rows[0] ?? null
}

/** Make the person's open links useless: all of them, or those for one purpose. */
export async function closeAccountTokens(
  db: AuthDb,
  userId: string,
  purpose?: AccountTokenPurpose,
  now = new Date(),
): Promise<void> {
  await db
    .update(accountTokens)
    .set({ replacedAt: now })
    .where(
      and(
        eq(accountTokens.userId, userId),
        ...(purpose === undefined ? [] : [eq(accountTokens.purpose, purpose)]),
        isNull(accountTokens.usedAt),
        isNull(accountTokens.replacedAt),
      ),
    )
}

/** Count one try, or return false when the tries are used up. */
export async function countTokenAttempt(
  db: AuthDb,
  tokenId: string,
  maxAttempts: number,
): Promise<boolean> {
  const rows = await db
    .update(accountTokens)
    .set({ attempts: sql`${accountTokens.attempts} + 1` })
    .where(
      and(
        eq(accountTokens.id, tokenId),
        lt(accountTokens.attempts, maxAttempts),
        isNull(accountTokens.usedAt),
        isNull(accountTokens.replacedAt),
      ),
    )
    .returning({ id: accountTokens.id })
  return rows.length === 1
}

/** Use a token up. True for exactly one caller. */
export async function claimAccountToken(
  db: AuthDb,
  tokenId: string,
  now = new Date(),
): Promise<boolean> {
  const rows = await db
    .update(accountTokens)
    .set({ usedAt: now })
    .where(
      and(
        eq(accountTokens.id, tokenId),
        isNull(accountTokens.usedAt),
        isNull(accountTokens.replacedAt),
        gt(accountTokens.expiresAt, now),
      ),
    )
    .returning({ id: accountTokens.id })
  return rows.length === 1
}

/** Undo a transaction without an error for the caller. */
class NotApplied extends Error {}

async function allOrNothing(
  db: Database,
  run: (tx: Parameters<Parameters<Database["transaction"]>[0]>[0]) => Promise<void>,
): Promise<boolean> {
  try {
    await db.transaction(run)
    return true
  } catch (err) {
    if (err instanceof NotApplied) return false
    throw err
  }
}

// --- signing in ------------------------------------------------------------

/** The password hash as it is now. Nobody sets another before the transaction ends. */
async function holdPassword(tx: AuthDb, userId: string): Promise<string | undefined> {
  const rows = await tx
    .select({ passwordHash: credentials.passwordHash })
    .from(credentials)
    .where(eq(credentials.userId, userId))
    .for("share")
  return rows[0]?.passwordHash
}

/**
 * A session for a password or a sign-in challenge that was checked a moment
 * ago; the challenge is used up. Null when it does not count any more.
 *
 * Checking a password takes a tenth of a second, and a new one can be set in
 * that time. That ends every session, but one made for the old password right
 * afterwards would stay for weeks. The lock settles who is first: either this
 * session is there before the password changes and ends with the others, or
 * this waits for the change and then sees it.
 */
export async function insertProvenSession(
  db: Database,
  row: Parameters<typeof insertSession>[1],
  proof: { passwordHash: string } | { challengeId: string },
) {
  return db.transaction(async (tx) => {
    const passwordHash = await holdPassword(tx, row.userId)
    const counts =
      "passwordHash" in proof
        ? proof.passwordHash === passwordHash
        : await claimAccountToken(tx, proof.challengeId)
    return counts ? insertSession(tx, row) : null
  })
}

// --- password and address --------------------------------------------------

/**
 * Set a new password with a link. Every session and every other open link of
 * the person ends, so whoever knew the old password is out. Having read the
 * mail also proves the address.
 */
export async function resetPasswordWithToken(
  db: Database,
  input: { tokenId: string; userId: string; email: string; passwordHash: string },
  now = new Date(),
): Promise<boolean> {
  return allOrNothing(db, async (tx) => {
    if (!(await claimAccountToken(tx, input.tokenId, now))) throw new NotApplied()
    const verified = await tx
      .update(users)
      .set({ emailVerifiedAt: sql`COALESCE(${users.emailVerifiedAt}, ${now.toISOString()})` })
      .where(and(eq(users.id, input.userId), eq(users.email, input.email), isNull(users.deletedAt)))
      .returning({ id: users.id })
    if (verified.length === 0) throw new NotApplied()
    await upsertCredential(tx, input.userId, input.passwordHash)
    await revokeUserSessions(tx, input.userId)
    await closeAccountTokens(tx, input.userId, undefined, now)
  })
}

/** Set a new password while signed in. Every other session and open link ends. */
export async function changePassword(
  db: Database,
  input: { userId: string; passwordHash: string; keepSessionId: string },
): Promise<void> {
  await db.transaction(async (tx) => {
    await upsertCredential(tx, input.userId, input.passwordHash)
    await revokeOtherSessions(tx, input.userId, input.keepSessionId)
    await closeAccountTokens(tx, input.userId)
  })
}

/** Confirm the address the link was sent to, if it still is the person's address. */
export async function confirmEmailWithToken(
  db: Database,
  input: { tokenId: string; userId: string; email: string },
  now = new Date(),
): Promise<boolean> {
  return allOrNothing(db, async (tx) => {
    if (!(await claimAccountToken(tx, input.tokenId, now))) throw new NotApplied()
    const rows = await tx
      .update(users)
      .set({ emailVerifiedAt: now, updatedAt: now })
      .where(and(eq(users.id, input.userId), eq(users.email, input.email), isNull(users.deletedAt)))
      .returning({ id: users.id })
    if (rows.length === 0) throw new NotApplied()
  })
}

/**
 * Move the account to the address the link was sent to. Links that went to
 * the old address stop working. Throws a unique violation when somebody else
 * took the address in the meantime; then the link stays usable.
 */
export async function changeEmailWithToken(
  db: Database,
  input: { tokenId: string; userId: string; email: string },
  now = new Date(),
): Promise<boolean> {
  return allOrNothing(db, async (tx) => {
    if (!(await claimAccountToken(tx, input.tokenId, now))) throw new NotApplied()
    const rows = await tx
      .update(users)
      .set({ email: input.email, emailVerifiedAt: now, updatedAt: now })
      .where(and(eq(users.id, input.userId), isNull(users.deletedAt)))
      .returning({ id: users.id })
    if (rows.length === 0) throw new NotApplied()
    await closeAccountTokens(tx, input.userId, undefined, now)
  })
}

export async function updateUserName(db: AuthDb, userId: string, name: string): Promise<void> {
  await db
    .update(users)
    .set({ name, updatedAt: new Date(), updatedBy: userId })
    .where(and(eq(users.id, userId), isNull(users.deletedAt)))
}

// --- two-step sign-in ------------------------------------------------------

export async function findTwoStep(db: AuthDb, userId: string): Promise<UserTwoStepRow | null> {
  const rows = await db.select().from(userTwoStep).where(eq(userTwoStep.userId, userId)).limit(1)
  return rows[0] ?? null
}

/** Keep a secret that still has to be confirmed. False when two-step sign-in is already on. */
export async function startTwoStep(
  db: AuthDb,
  userId: string,
  sealedSecret: string,
): Promise<boolean> {
  const now = new Date()
  const rows = await db
    .insert(userTwoStep)
    .values({ userId, sealedSecret })
    .onConflictDoUpdate({
      target: userTwoStep.userId,
      set: { sealedSecret, lastUsedStep: null, updatedAt: now },
      setWhere: isNull(userTwoStep.confirmedAt),
    })
    .returning({ userId: userTwoStep.userId })
  return rows.length === 1
}

/** Turn it on. False when it is on already, or another secret was started meanwhile. */
export async function confirmTwoStep(
  db: Database,
  input: { userId: string; sealedSecret: string; step: number; codeHashes: string[] },
  now = new Date(),
): Promise<boolean> {
  return allOrNothing(db, async (tx) => {
    const rows = await tx
      .update(userTwoStep)
      .set({ confirmedAt: now, lastUsedStep: input.step, updatedAt: now })
      .where(
        and(
          eq(userTwoStep.userId, input.userId),
          eq(userTwoStep.sealedSecret, input.sealedSecret),
          isNull(userTwoStep.confirmedAt),
        ),
      )
      .returning({ userId: userTwoStep.userId })
    if (rows.length === 0) throw new NotApplied()
    await replaceRecoveryCodes(tx, input.userId, input.codeHashes)
  })
}

/** Accept the code of one 30-second step. False when it, or a later one, was used before. */
export async function useTwoStepStep(db: AuthDb, userId: string, step: number): Promise<boolean> {
  const rows = await db
    .update(userTwoStep)
    .set({ lastUsedStep: step, updatedAt: new Date() })
    .where(
      and(
        eq(userTwoStep.userId, userId),
        isNotNull(userTwoStep.confirmedAt),
        or(isNull(userTwoStep.lastUsedStep), lt(userTwoStep.lastUsedStep, step)),
      ),
    )
    .returning({ userId: userTwoStep.userId })
  return rows.length === 1
}

export async function useRecoveryCode(
  db: AuthDb,
  userId: string,
  codeHash: string,
): Promise<boolean> {
  const rows = await db
    .update(userRecoveryCodes)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(userRecoveryCodes.userId, userId),
        eq(userRecoveryCodes.codeHash, codeHash),
        isNull(userRecoveryCodes.usedAt),
      ),
    )
    .returning({ id: userRecoveryCodes.id })
  return rows.length === 1
}

export async function replaceRecoveryCodes(
  db: AuthDb,
  userId: string,
  codeHashes: string[],
): Promise<void> {
  await db.delete(userRecoveryCodes).where(eq(userRecoveryCodes.userId, userId))
  await db.insert(userRecoveryCodes).values(codeHashes.map((codeHash) => ({ userId, codeHash })))
}

export async function countRecoveryCodes(db: AuthDb, userId: string): Promise<number> {
  const rows = await db
    .select({ value: count() })
    .from(userRecoveryCodes)
    .where(and(eq(userRecoveryCodes.userId, userId), isNull(userRecoveryCodes.usedAt)))
  return rows[0]?.value ?? 0
}

export async function removeTwoStep(db: Database, userId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.delete(userRecoveryCodes).where(eq(userRecoveryCodes.userId, userId))
    await tx.delete(userTwoStep).where(eq(userTwoStep.userId, userId))
  })
}

// --- sessions --------------------------------------------------------------

/** The sessions somebody could use right now, latest first. */
export async function listUsableSessions(
  db: AuthDb,
  userId: string,
  limits: { now: Date; usedAfter: Date },
) {
  return db
    .select()
    .from(sessions)
    .where(
      and(
        eq(sessions.userId, userId),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, limits.now),
        gt(sessions.lastUsedAt, limits.usedAfter),
      ),
    )
    .orderBy(desc(sessions.lastUsedAt), desc(sessions.id))
    .limit(100)
}

export async function revokeSession(
  db: AuthDb,
  userId: string,
  sessionId: string,
): Promise<boolean> {
  const now = new Date()
  const rows = await db
    .update(sessions)
    .set({ revokedAt: now, updatedAt: now })
    .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId), isNull(sessions.revokedAt)))
    .returning({ id: sessions.id })
  return rows.length === 1
}

export async function revokeOtherSessions(
  db: AuthDb,
  userId: string,
  keepSessionId: string,
): Promise<number> {
  const now = new Date()
  const rows = await db
    .update(sessions)
    .set({ revokedAt: now, updatedAt: now })
    .where(
      and(eq(sessions.userId, userId), ne(sessions.id, keepSessionId), isNull(sessions.revokedAt)),
    )
    .returning({ id: sessions.id })
  return rows.length
}

// --- workspaces of a person ------------------------------------------------

/** Move a session to another workspace. The caller has checked the membership. */
export async function setSessionWorkspace(
  db: AuthDb,
  userId: string,
  sessionId: string,
  workspaceId: string,
): Promise<void> {
  await db
    .update(sessions)
    .set({ workspaceId, updatedAt: new Date() })
    .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)))
}

/** Where the person worked last, so that signing in continues there. */
export async function findLastWorkspaceId(db: AuthDb, userId: string): Promise<string | null> {
  const rows = await db
    .select({ workspaceId: sessions.workspaceId })
    .from(sessions)
    .where(and(eq(sessions.userId, userId), isNotNull(sessions.workspaceId)))
    .orderBy(desc(sessions.lastUsedAt))
    .limit(1)
  return rows[0]?.workspaceId ?? null
}

export async function listWorkspacesOfUser(db: AuthDb, userId: string) {
  return db
    .select({
      workspaceId: workspaces.id,
      name: workspaces.name,
      logoUrl: workspaces.logoUrl,
      role: memberships.role,
    })
    .from(memberships)
    .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
    .where(
      and(
        eq(memberships.userId, userId),
        isNull(memberships.deletedAt),
        isNull(workspaces.deletedAt),
      ),
    )
    .orderBy(workspaces.name, workspaces.id)
}

export async function createWorkspaceForUser(
  db: Database,
  input: { userId: string; name: string; slug: string },
): Promise<string> {
  return db.transaction(async (tx) => {
    const [workspace] = await tx
      .insert(workspaces)
      .values({
        name: input.name,
        slug: input.slug,
        createdBy: input.userId,
        updatedBy: input.userId,
      })
      .returning({ id: workspaces.id })
    if (!workspace) throw new Error("accounts: workspace insert returned no row")
    await tx.insert(memberships).values({
      workspaceId: workspace.id,
      userId: input.userId,
      role: "owner",
      createdBy: input.userId,
      updatedBy: input.userId,
    })
    return workspace.id
  })
}

/**
 * Write a change of somebody's account to the audit log of every workspace
 * they work in: how a member signs in concerns each of them.
 */
export async function auditAccountChange(
  db: AuthDb,
  input: { userId: string; action: string; after?: unknown; correlationId?: string | null },
): Promise<void> {
  const active = await db
    .select({ workspaceId: memberships.workspaceId })
    .from(memberships)
    .where(and(eq(memberships.userId, input.userId), isNull(memberships.deletedAt)))
  if (active.length === 0) return
  await db.insert(auditEvents).values(
    active.map(({ workspaceId }) => ({
      workspaceId,
      actorId: input.userId,
      action: input.action,
      object: "account",
      recordId: input.userId,
      after: input.after ?? null,
      correlationId: input.correlationId ?? null,
      createdBy: input.userId,
    })),
  )
}

// --- accepting an invitation -----------------------------------------------

/** What an invitation link leads to. The caller decides whether it still counts. */
export async function findInvitationByTokenHash(db: AuthDb, tokenHash: string) {
  const rows = await db
    .select({
      id: workspaceInvites.id,
      workspaceId: workspaceInvites.workspaceId,
      workspaceName: workspaces.name,
      email: workspaceInvites.email,
      role: workspaceInvites.role,
      expiresAt: workspaceInvites.expiresAt,
      acceptedAt: workspaceInvites.acceptedAt,
      revokedAt: workspaceInvites.revokedAt,
      inviterName: users.name,
      /** Null when whoever invited is not in the workspace any more. */
      inviterRole: memberships.role,
    })
    .from(workspaceInvites)
    .innerJoin(workspaces, eq(workspaces.id, workspaceInvites.workspaceId))
    .leftJoin(users, eq(users.id, workspaceInvites.invitedBy))
    .leftJoin(
      memberships,
      and(
        eq(memberships.userId, workspaceInvites.invitedBy),
        eq(memberships.workspaceId, workspaceInvites.workspaceId),
        isNull(memberships.deletedAt),
      ),
    )
    .where(
      and(
        eq(workspaceInvites.tokenHash, tokenHash),
        isNull(workspaceInvites.deletedAt),
        isNull(workspaces.deletedAt),
      ),
    )
    .limit(1)
  return rows[0] ?? null
}

export type AcceptedInvitationRow = {
  userId: string
  workspaceId: string
  membershipId: string
  role: string
  /** False for somebody who was in the workspace already. */
  joined: boolean
}

/**
 * Accept an invitation: the account (for a new person), the membership and
 * the invitation change together or not at all. Null when it was used,
 * withdrawn or replaced in the meantime. Throws a unique violation when a new
 * person's address got an account in the meantime.
 */
export async function acceptInvitation(
  db: Database,
  input: {
    tokenHash: string
    person: { userId: string } | { name: string; passwordHash: string }
  },
  now = new Date(),
): Promise<AcceptedInvitationRow | null> {
  return db.transaction(async (tx) => {
    // First, so that of two people with the same link the second waits here
    // and then finds it used.
    const [invite] = await tx
      .update(workspaceInvites)
      .set({ acceptedAt: now, updatedAt: now })
      .where(
        and(
          eq(workspaceInvites.tokenHash, input.tokenHash),
          isNull(workspaceInvites.acceptedAt),
          isNull(workspaceInvites.revokedAt),
          isNull(workspaceInvites.deletedAt),
          gt(workspaceInvites.expiresAt, now),
        ),
      )
      .returning()
    if (!invite) return null

    // Only a link that we mailed proves the address (0460_accounts.sql).
    const verifiedAt = invite.emailedAt === null ? null : now
    let userId: string
    if ("userId" in input.person) {
      userId = input.person.userId
      if (verifiedAt !== null) {
        await tx
          .update(users)
          .set({ emailVerifiedAt: verifiedAt })
          .where(
            and(eq(users.id, userId), eq(users.email, invite.email), isNull(users.emailVerifiedAt)),
          )
      }
    } else {
      const [user] = await tx
        .insert(users)
        .values({
          email: invite.email,
          name: input.person.name,
          emailVerifiedAt: verifiedAt,
          lastLoginAt: now,
        })
        .returning({ id: users.id })
      if (!user) throw new Error("accounts: user insert returned no row")
      userId = user.id
      await tx.insert(credentials).values({ userId, passwordHash: input.person.passwordHash })
    }

    const [active] = await tx
      .select({ id: memberships.id })
      .from(memberships)
      .where(
        and(
          eq(memberships.workspaceId, invite.workspaceId),
          eq(memberships.userId, userId),
          isNull(memberships.deletedAt),
        ),
      )
    const [membership] = await tx
      .insert(memberships)
      .values({
        workspaceId: invite.workspaceId,
        userId,
        role: invite.role,
        createdBy: invite.invitedBy,
        updatedBy: userId,
      })
      .onConflictDoUpdate({
        target: [memberships.workspaceId, memberships.userId],
        set: {
          // Somebody who was deactivated comes back with the role of the
          // invitation. An active member keeps the role they have.
          role: sql`CASE WHEN ${memberships.deletedAt} IS NULL THEN ${memberships.role} ELSE EXCLUDED.role END`,
          deletedAt: null,
          updatedAt: now,
          updatedBy: userId,
        },
      })
      .returning({ id: memberships.id, role: memberships.role })
    if (!membership) throw new Error("accounts: membership upsert returned no row")

    await tx
      .update(workspaceInvites)
      .set({ acceptedBy: userId })
      .where(
        and(
          eq(workspaceInvites.id, invite.id),
          eq(workspaceInvites.workspaceId, invite.workspaceId),
        ),
      )
    return {
      userId,
      workspaceId: invite.workspaceId,
      membershipId: membership.id,
      role: membership.role,
      joined: active === undefined,
    }
  })
}
