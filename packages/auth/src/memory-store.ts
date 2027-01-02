import type {
  AccountTokenRecord,
  AuthMembershipRecord,
  AuthSessionRecord,
  AuthStore,
  AuthUserRecord,
  InvitationRecord,
  TwoStepRecord,
} from "./store"

/** What recordAccountChange() was called with, for assertions. */
export type RecordedAccountChange = Parameters<AuthStore["recordAccountChange"]>[0]

export type MemoryInvitation = Omit<InvitationRecord, "workspaceName" | "inviterRole"> & {
  tokenHash: string
  invitedBy: string | null
  /** Was the current link mailed by us? Only then does it prove the address. */
  emailed: boolean
}

export type MemoryAuthStore = AuthStore & {
  /** The rows behind the store, for arranging and checking a test. */
  readonly data: {
    users: Map<string, AuthUserRecord>
    memberships: AuthMembershipRecord[]
    workspaces: Map<string, { name: string; slug: string }>
    sessions: Map<string, AuthSessionRecord>
    tokens: (AccountTokenRecord & { attempts: number })[]
    invitations: MemoryInvitation[]
    changes: RecordedAccountChange[]
  }
}

/**
 * Hermetic in-memory `AuthStore` for unit tests. No I/O. It follows the
 * database in what it refuses, but not in what happens at the same moment:
 * races are tested against Postgres.
 */
export function createMemoryAuthStore(seed?: {
  users?: (Omit<AuthUserRecord, "emailVerifiedAt"> & { emailVerifiedAt?: Date | null })[]
  memberships?: AuthMembershipRecord[]
  passwordHashes?: Record<string, string>
  sessions?: (Omit<AuthSessionRecord, "createdAt"> & { createdAt?: Date })[]
}): MemoryAuthStore {
  const users = new Map<string, AuthUserRecord>()
  const memberships: AuthMembershipRecord[] = [...(seed?.memberships ?? [])]
  const workspaces = new Map<string, { name: string; slug: string }>()
  const passwordHashes = new Map(Object.entries(seed?.passwordHashes ?? {}))
  const sessions = new Map<string, AuthSessionRecord>()
  const tokens: (AccountTokenRecord & { attempts: number })[] = []
  const twoSteps = new Map<string, TwoStepRecord & { lastUsedStep: number | null }>()
  const recoveryCodes = new Map<string, Set<string>>()
  const invitations: MemoryInvitation[] = []
  const changes: RecordedAccountChange[] = []
  let seq = 0

  for (const u of seed?.users ?? []) users.set(u.id, { emailVerifiedAt: new Date(), ...u })
  for (const s of seed?.sessions ?? []) {
    sessions.set(s.tokenHash, { createdAt: new Date(), ...s })
  }

  const isOpen = (t: AccountTokenRecord) => t.usedAt === null && t.replacedAt === null
  const sessionsOf = (userId: string) => [...sessions.values()].filter((s) => s.userId === userId)
  const findByEmail = (email: string) => [...users.values()].find((u) => u.email === email)

  function claim(tokenId: string): boolean {
    const token = tokens.find((t) => t.id === tokenId && isOpen(t) && t.expiresAt > new Date())
    if (token) token.usedAt = new Date()
    return token !== undefined
  }
  function closeTokens(userId: string, purpose?: string): void {
    for (const t of tokens) {
      if (t.userId === userId && isOpen(t) && (purpose ?? t.purpose) === t.purpose) {
        t.replacedAt = new Date()
      }
    }
  }
  function revokeAll(userId: string, except?: string): number {
    const open = sessionsOf(userId).filter((s) => s.revokedAt === null && s.id !== except)
    for (const s of open) s.revokedAt = new Date()
    return open.length
  }

  return {
    data: { users, memberships, workspaces, sessions, tokens, invitations, changes },

    async findUserByEmail(email) {
      const user = findByEmail(email)
      return user ? { ...user } : null
    },
    async findUserById(id) {
      const user = users.get(id)
      return user ? { ...user } : null
    },
    async listMembershipsForUser(userId) {
      return memberships.filter((m) => m.userId === userId).map((m) => ({ ...m }))
    },
    async findWorkspaceBySlug(slug) {
      for (const [id, workspace] of workspaces) if (workspace.slug === slug) return { id }
      return null
    },
    async getPasswordHash(userId) {
      return passwordHashes.get(userId) ?? null
    },
    async createUserWithWorkspace(input) {
      if (findByEmail(input.email)) return null
      seq += 1
      const userId = `user_mem_${seq}`
      const workspaceId = `ws_mem_${seq}`
      users.set(userId, { id: userId, email: input.email, name: input.name, emailVerifiedAt: null })
      workspaces.set(workspaceId, { name: input.workspaceName, slug: input.workspaceSlug })
      memberships.push({ userId, workspaceId, role: "owner" })
      passwordHashes.set(userId, input.passwordHash)
      return { userId, workspaceId }
    },
    async updateUserName(userId, name) {
      const user = users.get(userId)
      if (user) user.name = name
    },
    async touchLastLogin() {},

    async createProvenSession(input, proof) {
      const counts =
        "passwordHash" in proof
          ? passwordHashes.get(input.userId) === proof.passwordHash
          : claim(proof.challengeId)
      return counts ? this.createSession(input) : null
    },
    async createSession(input) {
      seq += 1
      const row: AuthSessionRecord = {
        id: `sess_mem_${seq}`,
        createdAt: new Date(),
        lastUsedAt: new Date(),
        revokedAt: null,
        ...input,
      }
      sessions.set(row.tokenHash, row)
      return { ...row }
    },
    async findSessionByTokenHash(tokenHash) {
      const row = sessions.get(tokenHash)
      return row ? { ...row } : null
    },
    async touchSession(id) {
      for (const row of sessions.values()) if (row.id === id) row.lastUsedAt = new Date()
    },
    async revokeSessionByTokenHash(tokenHash) {
      const row = sessions.get(tokenHash)
      if (row) row.revokedAt = new Date()
    },
    async listUsableSessions(userId, { now, usedAfter }) {
      return sessionsOf(userId)
        .filter((s) => s.revokedAt === null && s.expiresAt > now && s.lastUsedAt > usedAfter)
        .sort((a, b) => b.lastUsedAt.getTime() - a.lastUsedAt.getTime())
        .map((s) => ({ ...s }))
    },
    async revokeSession(userId, sessionId) {
      const row = sessionsOf(userId).find((s) => s.id === sessionId && s.revokedAt === null)
      if (row) row.revokedAt = new Date()
      return row !== undefined
    },
    async revokeOtherSessions(userId, keepSessionId) {
      return revokeAll(userId, keepSessionId)
    },
    async setSessionWorkspace(userId, sessionId, workspaceId) {
      const row = sessionsOf(userId).find((s) => s.id === sessionId)
      if (row) row.workspaceId = workspaceId
    },
    async findLastWorkspaceId(userId) {
      const [last] = sessionsOf(userId)
        .filter((s) => s.workspaceId !== null)
        .sort((a, b) => b.lastUsedAt.getTime() - a.lastUsedAt.getTime())
      return last?.workspaceId ?? null
    },

    async createAccountToken({ passwordHash, ...input }) {
      if (passwordHash !== undefined && passwordHashes.get(input.userId) !== passwordHash) {
        return false
      }
      if (input.purpose !== "sign_in") closeTokens(input.userId, input.purpose)
      seq += 1
      tokens.push({ id: `token_mem_${seq}`, usedAt: null, replacedAt: null, attempts: 0, ...input })
      return true
    },
    async findAccountToken(tokenHash) {
      const token = tokens.find((t) => t.tokenHash === tokenHash)
      return token ? { ...token } : null
    },
    async findOpenAccountToken(userId, purpose) {
      const token = tokens.find(
        (t) =>
          t.userId === userId && t.purpose === purpose && isOpen(t) && t.expiresAt > new Date(),
      )
      return token ? { ...token } : null
    },
    async closeAccountTokens(userId, purpose) {
      closeTokens(userId, purpose)
    },
    async countTokenAttempt(tokenId, maxAttempts) {
      const token = tokens.find((t) => t.id === tokenId && isOpen(t) && t.attempts < maxAttempts)
      if (token) token.attempts += 1
      return token !== undefined
    },

    async resetPassword(input) {
      const user = users.get(input.userId)
      if (!user || user.email !== input.email || !claim(input.tokenId)) return false
      user.emailVerifiedAt ??= new Date()
      passwordHashes.set(user.id, input.passwordHash)
      revokeAll(user.id)
      closeTokens(user.id)
      return true
    },
    async changePassword(input) {
      passwordHashes.set(input.userId, input.passwordHash)
      revokeAll(input.userId, input.keepSessionId)
      closeTokens(input.userId)
    },
    async confirmEmail(input) {
      const user = users.get(input.userId)
      if (!user || user.email !== input.email || !claim(input.tokenId)) return false
      user.emailVerifiedAt = new Date()
      return true
    },
    async changeEmail(input) {
      if (findByEmail(input.email)) return "email_taken"
      const user = users.get(input.userId)
      if (!user || !claim(input.tokenId)) return "link_used"
      user.email = input.email
      user.emailVerifiedAt = new Date()
      closeTokens(user.id)
      return "changed"
    },

    async findTwoStep(userId) {
      const row = twoSteps.get(userId)
      return row ? { ...row } : null
    },
    async startTwoStep(userId, sealedSecret) {
      if (twoSteps.get(userId)?.confirmedAt) return false
      twoSteps.set(userId, { sealedSecret, confirmedAt: null, lastUsedStep: null })
      return true
    },
    async confirmTwoStep(input) {
      const row = twoSteps.get(input.userId)
      if (!row || row.confirmedAt || row.sealedSecret !== input.sealedSecret) return false
      row.confirmedAt = new Date()
      row.lastUsedStep = input.step
      recoveryCodes.set(input.userId, new Set(input.codeHashes))
      return true
    },
    async useTwoStepStep(userId, step) {
      const row = twoSteps.get(userId)
      if (!row?.confirmedAt || (row.lastUsedStep !== null && row.lastUsedStep >= step)) return false
      row.lastUsedStep = step
      return true
    },
    async useRecoveryCode(userId, codeHash) {
      return recoveryCodes.get(userId)?.delete(codeHash) ?? false
    },
    async replaceRecoveryCodes(userId, codeHashes) {
      recoveryCodes.set(userId, new Set(codeHashes))
    },
    async countRecoveryCodes(userId) {
      return recoveryCodes.get(userId)?.size ?? 0
    },
    async removeTwoStep(userId) {
      twoSteps.delete(userId)
      recoveryCodes.delete(userId)
    },

    async listWorkspacesOfUser(userId) {
      return memberships
        .filter((m) => m.userId === userId)
        .map((m) => ({
          workspaceId: m.workspaceId,
          name: workspaces.get(m.workspaceId)?.name ?? m.workspaceId,
          logoUrl: null,
          role: m.role,
        }))
    },
    async createWorkspaceForUser(input) {
      if ([...workspaces.values()].some((w) => w.slug === input.slug)) return null
      seq += 1
      const workspaceId = `ws_mem_${seq}`
      workspaces.set(workspaceId, { name: input.name, slug: input.slug })
      memberships.push({ userId: input.userId, workspaceId, role: "owner" })
      return workspaceId
    },
    async findInvitation(tokenHash) {
      const invite = invitations.find((i) => i.tokenHash === tokenHash)
      if (!invite) return null
      const inviter = memberships.find(
        (m) => m.userId === invite.invitedBy && m.workspaceId === invite.workspaceId,
      )
      return {
        ...invite,
        workspaceName: workspaces.get(invite.workspaceId)?.name ?? "",
        inviterRole: inviter?.role ?? null,
      }
    },
    async acceptInvitation({ tokenHash, person }) {
      const invite = invitations.find(
        (i) =>
          i.tokenHash === tokenHash && !i.acceptedAt && !i.revokedAt && i.expiresAt > new Date(),
      )
      if (!invite) return { status: "gone" }
      let userId: string
      if ("userId" in person) {
        userId = person.userId
        const user = users.get(userId)
        if (user && invite.emailed) user.emailVerifiedAt ??= new Date()
      } else {
        if (findByEmail(invite.email)) return { status: "email_taken" }
        seq += 1
        userId = `user_mem_${seq}`
        const emailVerifiedAt = invite.emailed ? new Date() : null
        users.set(userId, { id: userId, email: invite.email, name: person.name, emailVerifiedAt })
        passwordHashes.set(userId, person.passwordHash)
      }
      invite.acceptedAt = new Date()
      const { workspaceId, role } = invite
      const joined = !memberships.some((m) => m.userId === userId && m.workspaceId === workspaceId)
      if (joined) memberships.push({ userId, workspaceId, role })
      const membershipId = `${workspaceId}:${userId}`
      return { status: "accepted", userId, workspaceId, membershipId, joined }
    },

    async recordAccountChange(input) {
      changes.push(input)
    },
  }
}
