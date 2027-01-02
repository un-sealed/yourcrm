import type { AuthSessionRecord, AuthStore, AuthUserRecord } from "@unsealed-crm/auth"
import type { Database } from "@unsealed-crm/database"
import { writeAudit } from "@unsealed-crm/database"
import { isUniqueViolation } from "@unsealed-crm/database/src/postgres-errors"
import * as accounts from "@unsealed-crm/database/src/schema/accounts"
import * as auth from "@unsealed-crm/database/src/schema/auth"

/**
 * The one `AuthStore` on Postgres, for the session middleware and the account
 * routes alike. Building it opens no connection.
 *
 * Rows are copied field by field, so a column added to `users` or `sessions`
 * does not start to travel through the API by itself.
 */

type UserRow = NonNullable<Awaited<ReturnType<typeof auth.findUserById>>>
type SessionRow = NonNullable<Awaited<ReturnType<typeof auth.findSessionByTokenHash>>>

function toUser(row: UserRow | null): AuthUserRecord | null {
  if (!row) return null
  const { id, email, name, systemRole, emailVerifiedAt } = row
  return { id, email, name, systemRole, emailVerifiedAt }
}

function toSession(row: SessionRow): AuthSessionRecord {
  return {
    id: row.id,
    userId: row.userId,
    workspaceId: row.workspaceId,
    tokenHash: row.tokenHash,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
    lastUsedAt: row.lastUsedAt,
    userAgent: row.userAgent,
    revokedAt: row.revokedAt,
  }
}

/** Null instead of an error when somebody else took the address or name first. */
async function unlessTaken<T>(change: Promise<T>): Promise<T | null> {
  try {
    return await change
  } catch (err) {
    if (isUniqueViolation(err)) return null
    throw err
  }
}

export function createAuthStore(db: Database): AuthStore {
  return {
    findUserByEmail: async (email) => toUser(await auth.findUserByEmail(db, email)),
    findUserById: async (id) => toUser(await auth.findUserById(db, id)),
    listMembershipsForUser: async (userId) =>
      (await auth.listMembershipsForUser(db, userId)).map((row) => ({
        workspaceId: row.workspaceId,
        userId: row.userId,
        role: row.role ?? "viewer",
      })),
    findWorkspaceBySlug: async (slug) => {
      const row = await auth.findWorkspaceBySlug(db, slug)
      return row ? { id: row.id } : null
    },
    getPasswordHash: async (userId) => (await auth.getCredential(db, userId))?.passwordHash ?? null,
    createUserWithWorkspace: (input) => unlessTaken(auth.createUserWithWorkspace(db, input)),
    updateUserName: (userId, name) => accounts.updateUserName(db, userId, name),
    touchLastLogin: (userId) => auth.touchLastLogin(db, userId),

    createSession: async (input) => toSession(await auth.insertSession(db, input)),
    createProvenSession: async (input, proof) => {
      const row = await accounts.insertProvenSession(db, input, proof)
      return row ? toSession(row) : null
    },
    findSessionByTokenHash: async (tokenHash) => {
      const row = await auth.findSessionByTokenHash(db, tokenHash)
      return row ? toSession(row) : null
    },
    touchSession: (id) => auth.touchSession(db, id),
    revokeSessionByTokenHash: (tokenHash) => auth.revokeSessionByTokenHash(db, tokenHash),
    listUsableSessions: async (userId, limits) =>
      (await accounts.listUsableSessions(db, userId, limits)).map(toSession),
    revokeSession: (userId, sessionId) => accounts.revokeSession(db, userId, sessionId),
    revokeOtherSessions: (userId, keep) => accounts.revokeOtherSessions(db, userId, keep),
    setSessionWorkspace: (userId, sessionId, workspaceId) =>
      accounts.setSessionWorkspace(db, userId, sessionId, workspaceId),
    findLastWorkspaceId: (userId) => accounts.findLastWorkspaceId(db, userId),

    createAccountToken: (input) => accounts.issueAccountToken(db, input),
    findAccountToken: (tokenHash) => accounts.findAccountToken(db, tokenHash),
    findOpenAccountToken: (userId, purpose) => accounts.findOpenAccountToken(db, userId, purpose),
    closeAccountTokens: (userId, purpose) => accounts.closeAccountTokens(db, userId, purpose),
    countTokenAttempt: (tokenId, max) => accounts.countTokenAttempt(db, tokenId, max),

    resetPassword: (input) => accounts.resetPasswordWithToken(db, input),
    changePassword: (input) => accounts.changePassword(db, input),
    confirmEmail: (input) => accounts.confirmEmailWithToken(db, input),
    changeEmail: async (input) => {
      const changed = await unlessTaken(accounts.changeEmailWithToken(db, input))
      if (changed === null) return "email_taken"
      return changed ? "changed" : "link_used"
    },

    findTwoStep: (userId) => accounts.findTwoStep(db, userId),
    startTwoStep: (userId, sealedSecret) => accounts.startTwoStep(db, userId, sealedSecret),
    confirmTwoStep: (input) => accounts.confirmTwoStep(db, input),
    useTwoStepStep: (userId, step) => accounts.useTwoStepStep(db, userId, step),
    useRecoveryCode: (userId, codeHash) => accounts.useRecoveryCode(db, userId, codeHash),
    replaceRecoveryCodes: (userId, codeHashes) =>
      db.transaction((tx) => accounts.replaceRecoveryCodes(tx, userId, codeHashes)),
    countRecoveryCodes: (userId) => accounts.countRecoveryCodes(db, userId),
    removeTwoStep: (userId) => accounts.removeTwoStep(db, userId),

    listWorkspacesOfUser: (userId) => accounts.listWorkspacesOfUser(db, userId),
    createWorkspaceForUser: (input) => unlessTaken(accounts.createWorkspaceForUser(db, input)),
    findInvitation: (tokenHash) => accounts.findInvitationByTokenHash(db, tokenHash),
    acceptInvitation: async (input) => {
      const accepted = await unlessTaken(
        accounts.acceptInvitation(db, input).then((row) => row ?? ("gone" as const)),
      )
      if (accepted === null) return { status: "email_taken" }
      if (accepted === "gone") return { status: "gone" }
      const { userId, workspaceId, membershipId, joined } = accepted
      return { status: "accepted", userId, workspaceId, membershipId, joined }
    },

    recordAccountChange: async ({ workspaceId, userId, action, after, correlationId }) => {
      if (workspaceId === undefined) {
        await accounts.auditAccountChange(db, { userId, action, after, correlationId })
        return
      }
      await writeAudit(db, {
        workspaceId,
        actorId: userId,
        action,
        object: action.split(".")[0] ?? "account",
        recordId: action.startsWith("workspace.") ? workspaceId : null,
        after,
        correlationId,
      })
    },
  }
}
