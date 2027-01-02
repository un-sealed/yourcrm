/**
 * Permission model: workspace -> object -> record -> field -> action.
 * See DATA-MODEL-CONTRACTS.md. Every mutation path (API, MCP, AI, worker)
 * must call `checkPermission` / `requirePermission` server-side.
 */

export const PERMISSION_ACTIONS = [
  "read",
  "create",
  "update",
  "delete",
  "export",
  "share",
  "send_external",
  "run_automation",
  "run_ai",
  "admin",
] as const

export type PermissionAction = (typeof PERMISSION_ACTIONS)[number]

export type PermissionContext = {
  workspaceId: string
  actorId: string
  /** Workspace role, resolved by @unsealed-crm/auth. Missing or unknown: refused. */
  role?: "owner" | "admin" | "member" | "viewer" | string
  object?: string
  recordId?: string
  field?: string
  action: PermissionAction
}

export type PermissionDecision = {
  allowed: boolean
  reason?: string
}

const ROLE_RANK = new Map<string | undefined, number>([
  ["owner", 100],
  ["admin", 80],
  ["member", 40],
  ["viewer", 10],
])

/** The lowest rank that runs a workspace: admins, and owners above them. */
const ADMIN_RANK = 80

const MIN_RANK: Record<PermissionAction, number> = {
  read: 10,
  create: 40,
  update: 40,
  delete: 80,
  export: 40,
  share: 40,
  send_external: 40,
  run_automation: 80,
  run_ai: 40,
  admin: 80,
}

/**
 * Foundation policy: role-rank gate. Domain packages may add
 * object/record/field-level policies on top, never instead of this call.
 *
 * A role that is missing or not one of the four is refused everything, also
 * reading: it means that the caller has no valid membership, and somebody
 * without one must not see the workspace.
 *
 * The reasons are shown as they are, to the person who was refused and in
 * the history of a workflow or agent that was. So they are plain sentences,
 * and they say who may do it instead of addressing "you".
 */
export function checkPermission(ctx: PermissionContext): PermissionDecision {
  if (!ctx.workspaceId || !ctx.actorId) {
    return { allowed: false, reason: "Sign in to a workspace to do this." }
  }
  const rank = ROLE_RANK.get(ctx.role)
  if (rank === undefined) {
    return { allowed: false, reason: "Only members of this workspace can do this." }
  }
  const required = MIN_RANK[ctx.action]
  if (rank >= required) return { allowed: true }
  return {
    allowed: false,
    reason:
      required >= ADMIN_RANK
        ? "Only an admin or owner can do this."
        : "Viewers cannot do this. Ask an admin or owner for more rights.",
  }
}

export class PermissionDeniedError extends Error {
  readonly code = "FORBIDDEN"
  constructor(
    readonly ctx: PermissionContext,
    reason?: string,
  ) {
    super(reason ?? "You do not have permission to do this.")
    this.name = "PermissionDeniedError"
  }
}

/** Caller of an installation-wide (system admin) operation. */
export type SystemPermissionContext = {
  actorId: string
  /** From the session: `system_admin` or absent. Workspace roles never count. */
  systemRole?: string | null
}

/**
 * Gate for software-level settings (AI provider, …). Only the
 * `system_admin` system role passes — a workspace owner/admin does not,
 * because these settings affect every workspace on the installation.
 */
export function requireSystemAdmin(ctx: SystemPermissionContext): void {
  if (ctx.systemRole !== "system_admin") {
    throw new PermissionDeniedError(
      { workspaceId: "", actorId: ctx.actorId, action: "admin", object: "system" },
      "Only system admins can do this",
    )
  }
}

export function requirePermission(ctx: PermissionContext): void {
  const decision = checkPermission(ctx)
  if (!decision.allowed) throw new PermissionDeniedError(ctx, decision.reason)
}
