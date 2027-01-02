import type { Session } from "./session"
import type { AccountTokenPurpose } from "./tokens"

/**
 * Persistence port for the auth services. Satisfied by the drizzle functions
 * in `@unsealed-crm/database` (`schema/auth.ts`, `schema/accounts.ts`) through
 * the one adapter in `apps/api/src/lib/auth-store.ts`, and by
 * `createMemoryAuthStore()` for hermetic tests. `@unsealed-crm/auth` never
 * imports `@unsealed-crm/database` (base packages must not depend on infra) —
 * this interface is the seam.
 *
 * Methods that return a boolean make a change that may happen only once.
 * They are atomic: of two callers at the same moment exactly one gets true.
 */

export type AuthUserRecord = {
  id: string
  email: string
  name: string | null
  /** Installation-wide role (`system_admin`), independent of workspaces. */
  systemRole?: string | null
  /** When the person proved that they read mail at this address. */
  emailVerifiedAt: Date | null
}

export type AuthMembershipRecord = {
  workspaceId: string
  userId: string
  role: string
}

export type AuthSessionRecord = {
  id: string
  userId: string
  /** Null for a person who is in no workspace. */
  workspaceId: string | null
  tokenHash: string
  createdAt: Date
  expiresAt: Date
  lastUsedAt: Date
  userAgent: string | null
  revokedAt: Date | null
}

export type AccountTokenRecord = {
  id: string
  userId: string
  purpose: AccountTokenPurpose
  tokenHash: string
  /** The address the link was sent to. */
  email: string
  expiresAt: Date
  usedAt: Date | null
  replacedAt: Date | null
}

export type TwoStepRecord = {
  sealedSecret: string
  /** Null while it is being set up. */
  confirmedAt: Date | null
}

export type InvitationRecord = {
  id: string
  workspaceId: string
  workspaceName: string
  email: string
  role: string
  expiresAt: Date
  acceptedAt: Date | null
  revokedAt: Date | null
  inviterName: string | null
  /** The inviter's role today; null when they are not in the workspace any more. */
  inviterRole: string | null
}

export type WorkspaceOfUser = {
  workspaceId: string
  name: string
  logoUrl: string | null
  role: string
}

export type NewSession = {
  userId: string
  workspaceId: string | null
  tokenHash: string
  expiresAt: Date
  userAgent: string | null
}

/** What somebody signs in with: the password that was right, or the challenge it was exchanged for. */
export type SignInProof = { passwordHash: string } | { challengeId: string }

export type AuthStore = {
  findUserByEmail(email: string): Promise<AuthUserRecord | null>
  findUserById(id: string): Promise<AuthUserRecord | null>
  listMembershipsForUser(userId: string): Promise<AuthMembershipRecord[]>
  findWorkspaceBySlug(slug: string): Promise<{ id: string } | null>
  getPasswordHash(userId: string): Promise<string | null>
  /**
   * Atomic: user + workspace + owner membership + credential. Null when the
   * address got an account since the caller looked.
   */
  createUserWithWorkspace(input: {
    email: string
    name: string
    passwordHash: string
    workspaceName: string
    workspaceSlug: string
  }): Promise<{ userId: string; workspaceId: string } | null>
  updateUserName(userId: string, name: string): Promise<void>
  touchLastLogin(userId: string): Promise<void>

  // --- sessions
  createSession(input: NewSession): Promise<AuthSessionRecord>
  /**
   * The same for somebody who was just checked; a challenge is used up. Null
   * when the password was changed or the challenge ended since then: a new
   * password ends every session, so none may be made for the old one after it.
   */
  createProvenSession(input: NewSession, proof: SignInProof): Promise<AuthSessionRecord | null>
  findSessionByTokenHash(tokenHash: string): Promise<AuthSessionRecord | null>
  touchSession(id: string): Promise<void>
  revokeSessionByTokenHash(tokenHash: string): Promise<void>
  /** Not revoked, not expired and used after `usedAfter`; the latest first. */
  listUsableSessions(
    userId: string,
    limits: { now: Date; usedAfter: Date },
  ): Promise<AuthSessionRecord[]>
  revokeSession(userId: string, sessionId: string): Promise<boolean>
  revokeOtherSessions(userId: string, keepSessionId: string): Promise<number>
  setSessionWorkspace(userId: string, sessionId: string, workspaceId: string): Promise<void>
  /** The workspace of the session the person used last. */
  findLastWorkspaceId(userId: string): Promise<string | null>

  // --- single-use links
  /**
   * Replaces the person's open link for the same purpose (except `sign_in`).
   * With `passwordHash`, false when that is not their password any more.
   */
  createAccountToken(input: {
    userId: string
    purpose: AccountTokenPurpose
    email: string
    tokenHash: string
    expiresAt: Date
    passwordHash?: string
  }): Promise<boolean>
  findAccountToken(tokenHash: string): Promise<AccountTokenRecord | null>
  findOpenAccountToken(
    userId: string,
    purpose: AccountTokenPurpose,
  ): Promise<AccountTokenRecord | null>
  closeAccountTokens(userId: string, purpose?: AccountTokenPurpose): Promise<void>
  /** Count one try; false when there were `maxAttempts` already. */
  countTokenAttempt(tokenId: string, maxAttempts: number): Promise<boolean>

  // --- password and address
  /** Uses the link up, sets the password, ends every session and every other link. */
  resetPassword(input: {
    tokenId: string
    userId: string
    email: string
    passwordHash: string
  }): Promise<boolean>
  /** Sets the password and ends every other session and every open link. */
  changePassword(input: {
    userId: string
    passwordHash: string
    keepSessionId: string
  }): Promise<void>
  confirmEmail(input: { tokenId: string; userId: string; email: string }): Promise<boolean>
  changeEmail(input: {
    tokenId: string
    userId: string
    email: string
  }): Promise<"changed" | "link_used" | "email_taken">

  // --- two-step sign-in
  findTwoStep(userId: string): Promise<TwoStepRecord | null>
  /** False when two-step sign-in is already on. */
  startTwoStep(userId: string, sealedSecret: string): Promise<boolean>
  confirmTwoStep(input: {
    userId: string
    sealedSecret: string
    step: number
    codeHashes: string[]
  }): Promise<boolean>
  /** False when this code, or a later one, was accepted before. */
  useTwoStepStep(userId: string, step: number): Promise<boolean>
  useRecoveryCode(userId: string, codeHash: string): Promise<boolean>
  replaceRecoveryCodes(userId: string, codeHashes: string[]): Promise<void>
  countRecoveryCodes(userId: string): Promise<number>
  removeTwoStep(userId: string): Promise<void>

  // --- workspaces and invitations
  listWorkspacesOfUser(userId: string): Promise<WorkspaceOfUser[]>
  /** Null when the slug was taken in the meantime. */
  createWorkspaceForUser(input: {
    userId: string
    name: string
    slug: string
  }): Promise<string | null>
  findInvitation(tokenHash: string): Promise<InvitationRecord | null>
  /** Atomic: the account (for a new person), the membership and the invitation. */
  acceptInvitation(input: {
    tokenHash: string
    person: { userId: string } | { name: string; passwordHash: string }
  }): Promise<
    | {
        status: "accepted"
        userId: string
        workspaceId: string
        membershipId: string
        /** False for somebody who was in the workspace already. */
        joined: boolean
      }
    | { status: "gone" | "email_taken" }
  >

  /**
   * Keep a trace for the admins: in every workspace the person works in, or
   * only in `workspaceId`. Never holds a password, code or token.
   */
  recordAccountChange(input: {
    userId: string
    action: string
    after?: unknown
    workspaceId?: string
    correlationId?: string | null
  }): Promise<void>
}

export type { Session }
