import { checkPermission } from "./policy"

/**
 * Record visibility — which CRM records (people, companies, deals, leads,
 * tasks, activities) a caller may see. ONE rule for every read path: the
 * record screens and API, search, the dashboard, reports and the AI
 * assistant, so an answer can never include a record its asker could not
 * open by hand, and vice versa.
 *
 *  - Workspace owners and admins see the whole workspace.
 *  - Everyone else sees the whole workspace only when the workspace's
 *    `recordVisibility` is `workspace`; otherwise (`own`, or unknown — fail
 *    closed) only records they own, created or are assigned.
 */

export type RecordVisibility = "own" | "workspace"

export type RecordVisibilityContext = {
  workspaceId: string
  actorId: string
  role?: string
  recordVisibility?: RecordVisibility
}

export type RecordScope = { kind: "workspace" } | { kind: "own"; actorId: string }

/** The rows a caller may read. Callers cannot widen it — it comes from the session. */
export function recordScopeFor(ctx: RecordVisibilityContext): RecordScope {
  const isAdmin = checkPermission({
    workspaceId: ctx.workspaceId,
    actorId: ctx.actorId,
    role: ctx.role ?? "viewer",
    action: "admin",
  }).allowed
  if (isAdmin || ctx.recordVisibility === "workspace") return { kind: "workspace" }
  return { kind: "own", actorId: ctx.actorId }
}

/** The fields that make a record "mine". Tasks add the assignee. */
export type OwnedRecord = {
  ownerId?: string | null
  createdBy?: string | null
  assigneeId?: string | null
}

/**
 * Whether one loaded record is visible to the caller. Accepts any record
 * shape (domain records are loosely typed); a missing field never matches.
 */
export function canSeeRecord(
  ctx: RecordVisibilityContext,
  record: OwnedRecord | { readonly [key: string]: unknown },
): boolean {
  const scope = recordScopeFor(ctx)
  if (scope.kind === "workspace") return true
  const fields = record as { readonly [key: string]: unknown }
  return ["ownerId", "createdBy", "assigneeId"].some(
    (field) => typeof fields[field] === "string" && fields[field] === scope.actorId,
  )
}

/** `null` = no restriction; otherwise the actor whose records may be listed. */
export function visibleToActor(ctx: RecordVisibilityContext): string | null {
  const scope = recordScopeFor(ctx)
  return scope.kind === "workspace" ? null : scope.actorId
}
