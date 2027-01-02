/**
 * Auth foundation. The real session provider (Better Auth / OAuth / SAML)
 * is wired in Phase 1 (spec 04-authentication). Until then this package
 * defines the stable `Session` contract every consumer codes against, plus
 * test helpers so API/MCP agents can develop without a live IdP.
 */

export const WORKSPACE_ROLES = ["owner", "admin", "member", "viewer"] as const

export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number]

/** Is this stored text one of the four roles? Nothing else may become a membership. */
export function isWorkspaceRole(role: string): role is WorkspaceRole {
  return (WORKSPACE_ROLES as readonly string[]).includes(role)
}

/**
 * Installation-wide role. A system admin runs the SOFTWARE (AI provider and
 * other instance settings), which is a different job from a workspace
 * owner/admin running their own team's CRM.
 */
export type SystemRole = "system_admin"

export type SessionUser = {
  id: string
  email: string
  name?: string
  /** Present only for system admins. */
  systemRole?: SystemRole
}

export type SessionMembership = {
  workspaceId: string
  role: WorkspaceRole
}

/**
 * How the caller proved who they are: the browser cookie, the same session
 * token sent as a bearer header, or a workspace API key.
 */
export type SessionOrigin = "cookie" | "bearer" | "api_key"

export type Session = {
  user: SessionUser
  memberships: SessionMembership[]
  /** Active workspace for the current request. */
  workspaceId?: string
  /**
   * The active workspace's record-visibility rule (`own` | `workspace`),
   * loaded by the API auth middleware. Absent means `own`.
   */
  recordVisibility?: "own" | "workspace"
  /**
   * Set by the API auth middleware. A key acts for the person who created it
   * but is not that person, so account and security routes refuse
   * `api_key` sessions. Absent in tests and non-HTTP callers.
   */
  via?: SessionOrigin
  expiresAt?: string
}

export class UnauthorizedError extends Error {
  readonly code = "UNAUTHORIZED"
  constructor(message = "Authentication required") {
    super(message)
    this.name = "UnauthorizedError"
  }
}

/** Resolve the active workspace or throw — every scoped route uses this. */
export function requireWorkspace(session: Session | null): string {
  if (!session) throw new UnauthorizedError()
  if (!session.workspaceId) throw new UnauthorizedError("No active workspace")
  return session.workspaceId
}

/** True when the caller is a system (software) admin. */
export function isSystemAdmin(session: Session | null): boolean {
  return session?.user.systemRole === "system_admin"
}

/**
 * Resolve the caller's role in the active workspace. "none" without a valid
 * membership there: the permission policy does not know that word and
 * refuses it everything, where "viewer" would let the caller read.
 */
export function roleInWorkspace(session: Session | null): WorkspaceRole | "none" {
  if (!session?.workspaceId) return "none"
  return session.memberships.find((m) => m.workspaceId === session.workspaceId)?.role ?? "none"
}

/** Test/dev helper: build a session without an IdP. */
export function devSession(overrides: Partial<Session> = {}): Session {
  return {
    user: { id: "user_dev", email: "dev@unsealed.local" },
    memberships: [{ workspaceId: "ws_dev", role: "owner" }],
    workspaceId: "ws_dev",
    ...overrides,
  }
}
