/**
 * Privilege-escalation rules for workspace membership (specs 40 + 41, P0).
 *
 * THIS IS THE SECURITY CORE OF THE MODULE.
 *
 * `@unsealed-crm/permissions` answers "may this actor administer the workspace at
 * all?" (role rank vs. required rank). It cannot answer the questions member
 * management actually turns on, because those depend on the *target* row and
 * on the rest of the workspace:
 *
 *   - may I change MY OWN role?                      -> never
 *   - may I change an OWNER's role / deactivate one? -> only if I am an owner
 *   - may I grant a role ABOVE my own?               -> never
 *   - may I remove the LAST owner?                   -> never, by anyone
 *
 * Without the last rule a workspace can be orphaned: no owner left, and
 * nobody able to create one. Without the first three, "admin" silently means
 * "owner", because an admin could promote themselves or demote the owner.
 *
 * These are pure functions over a described attempt so they are exhaustively
 * unit-testable without a database, and the service layer turns a denial into
 * the shared `PermissionDeniedError` (HTTP 403). They never *grant* anything:
 * a caller must already have passed `requirePermission()` before asking.
 */

/** Workspace access roles, highest first. Mirrors `memberships.role`. */
export const WORKSPACE_MEMBER_ROLES = ["owner", "admin", "member", "viewer"] as const

export type WorkspaceMemberRoleName = (typeof WORKSPACE_MEMBER_ROLES)[number]

export function isWorkspaceMemberRoleName(value: unknown): value is WorkspaceMemberRoleName {
  return typeof value === "string" && (WORKSPACE_MEMBER_ROLES as readonly string[]).includes(value)
}

/**
 * Rank ladder. Deliberately the same ordering as `ROLE_RANK` in
 * `@unsealed-crm/permissions/policy.ts` — this module compares two roles to each
 * other, which that package does not expose; it does not redefine who may do
 * what.
 */
const MEMBER_ROLE_RANK: Record<WorkspaceMemberRoleName, number> = {
  owner: 100,
  admin: 80,
  member: 40,
  viewer: 10,
}

/** Rank of a role string; unknown roles rank lowest (fail closed). */
export function workspaceRoleRank(role: string | null | undefined): number {
  if (!isWorkspaceMemberRoleName(role)) return 0
  return MEMBER_ROLE_RANK[role]
}

export type RoleGuardActor = {
  actorId: string
  /** The actor's role in this workspace, as resolved from their session. */
  actorRole: string
}

export type RoleGuardTarget = {
  membershipId: string
  userId: string
  role: string
  active: boolean
}

export type RoleGuardVerdict = { allowed: true } | { allowed: false; reason: string }

const ALLOWED: RoleGuardVerdict = { allowed: true }

function denied(reason: string): RoleGuardVerdict {
  return { allowed: false, reason }
}

/** Said when a change is refused because nobody could run the workspace afterwards. */
export const LAST_OWNER_REASON =
  "A workspace can't lose its last owner. Make somebody else an owner first."

export type RoleChangeAttempt = RoleGuardActor & {
  target: RoleGuardTarget
  nextRole: string
  /** Live owners in the workspace right now, counted from the database. */
  activeOwnerCount: number
}

/**
 * May `actor` set `target.role` to `nextRole`?
 *
 * Order matters: the self rule comes first so that "I promoted myself" is
 * reported as exactly that, and the last-owner rule comes last so it is only
 * reached by someone otherwise entitled to touch an owner.
 */
export function checkWorkspaceRoleChange(attempt: RoleChangeAttempt): RoleGuardVerdict {
  const { actorId, actorRole, target, nextRole, activeOwnerCount } = attempt

  if (!isWorkspaceMemberRoleName(nextRole)) {
    return denied(`'${nextRole}' is not a workspace role.`)
  }

  // 1. Self-escalation. No self role change at all: "raise" is the attack,
  //    and a self-demotion is the last-owner problem wearing a disguise.
  if (target.userId === actorId) {
    return denied("You can't change your own role. Ask another owner.")
  }

  // 2. Owner protection: only an owner may re-rank an owner.
  if (target.role === "owner" && actorRole !== "owner") {
    return denied("Only an owner can change an owner's role.")
  }

  // 3. No granting above your own rank (an admin cannot mint an owner).
  if (workspaceRoleRank(nextRole) > workspaceRoleRank(actorRole)) {
    return denied(`You can't give somebody the role '${nextRole}', because it outranks yours.`)
  }

  // 4. The workspace must keep at least one live owner.
  if (target.role === "owner" && nextRole !== "owner" && activeOwnerCount <= 1) {
    return denied(LAST_OWNER_REASON)
  }

  if (target.role === nextRole) return denied(`This person's role is '${nextRole}' already.`)

  return ALLOWED
}

export type MemberActivationAttempt = RoleGuardActor & {
  target: RoleGuardTarget
  /** True to reactivate, false to deactivate. */
  active: boolean
  activeOwnerCount: number
}

/**
 * May `actor` deactivate/reactivate `target`?
 *
 * Deactivation is a soft delete of the membership, so it removes an owner
 * just as effectively as a demotion does — the same three guards apply.
 */
export function checkWorkspaceMemberActivation(attempt: MemberActivationAttempt): RoleGuardVerdict {
  const { actorId, actorRole, target, active, activeOwnerCount } = attempt

  if (target.userId === actorId) {
    return denied("You can't deactivate or reactivate yourself.")
  }

  // Re-enabling an owner is as privileged as demoting one.
  if (target.role === "owner" && actorRole !== "owner") {
    return denied("Only an owner can deactivate or reactivate an owner.")
  }

  if (!active && target.role === "owner" && activeOwnerCount <= 1) {
    return denied(LAST_OWNER_REASON)
  }

  if (target.active === active) {
    return denied(active ? "This person is active already." : "This person is deactivated already.")
  }

  return ALLOWED
}

/**
 * May somebody with `role` leave? Everybody may, except the last owner.
 * Deactivating yourself stays forbidden (see above): leaving is the same
 * thing, done on purpose and under its own name.
 */
export function checkWorkspaceLeave(role: string, activeOwnerCount: number): RoleGuardVerdict {
  return role === "owner" && activeOwnerCount <= 1 ? denied(LAST_OWNER_REASON) : ALLOWED
}

export type InviteRoleAttempt = RoleGuardActor & { role: string }

/**
 * May `actor` invite somebody at `role`? An invitation is a future
 * membership, so it obeys the same ceiling: you cannot invite above your own
 * rank, or a workspace could be taken over by inviting a fresh owner.
 */
export function checkWorkspaceInviteRole(attempt: InviteRoleAttempt): RoleGuardVerdict {
  if (!isWorkspaceMemberRoleName(attempt.role)) {
    return denied(`'${attempt.role}' is not a workspace role.`)
  }
  if (workspaceRoleRank(attempt.role) > workspaceRoleRank(attempt.actorRole)) {
    return denied(`You can't invite somebody as '${attempt.role}', because it outranks your role.`)
  }
  return ALLOWED
}
