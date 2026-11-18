import { checkPermission, type PermissionAction } from "@unsealed-crm/permissions"

export type { PermissionAction }

/** Workspace roles, highest first. Mirrors `memberships.role`. */
export const WORKSPACE_ROLES = ["owner", "admin", "member", "viewer"] as const

export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number]

/**
 * Would the API allow `role` to perform `action`? Asks the SAME foundation
 * policy the server enforces (`@unsealed-crm/permissions`), so the UI and
 * the API cannot drift apart. This is ergonomics only — hiding a button is
 * never the security boundary; every service re-checks server-side.
 *
 * Module-specific rules that sit on top of the role rank (record ownership,
 * "this conversation is yours", …) are not modelled here; for those the UI
 * still relies on the API's 403.
 */
export function roleCan(role: string | null | undefined, action: PermissionAction): boolean {
  return checkPermission({ workspaceId: "ui", actorId: "ui", role: role ?? "viewer", action })
    .allowed
}

/** Lowest role that may perform `action`, for "ask an admin" copy. */
export function minimumRoleFor(action: PermissionAction): WorkspaceRole {
  const allowed = WORKSPACE_ROLES.filter((role) => roleCan(role, action))
  return allowed[allowed.length - 1] ?? "owner"
}

/**
 * One sentence explaining why `action` is unavailable to `role`, or `null`
 * when it is allowed. Used as the tooltip/title of a disabled control and
 * as the body of the "no access" page state.
 */
export function deniedReason(
  role: string | null | undefined,
  action: PermissionAction,
): string | null {
  if (roleCan(role, action)) return null
  const needed = minimumRoleFor(action)
  const who =
    needed === "member"
      ? "a member, admin or owner"
      : `an ${needed === "admin" ? "admin or owner" : "owner"}`
  return `Your role (${role ?? "viewer"}) can't do this — ask ${who} of this workspace.`
}

/** The caller's role in `workspaceId`, from `/auth/me` memberships. */
export function roleFromMemberships(
  memberships: readonly { workspaceId: string; role: string }[] | undefined,
  workspaceId: string | null | undefined,
): WorkspaceRole {
  if (!workspaceId || !memberships) return "viewer"
  const role = memberships.find((m) => m.workspaceId === workspaceId)?.role
  return (WORKSPACE_ROLES as readonly string[]).includes(role ?? "")
    ? (role as WorkspaceRole)
    : "viewer"
}
