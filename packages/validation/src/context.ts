/**
 * Shared service-call context.
 *
 * Lives here rather than in `@unsealed-crm/crm` so that packages sitting beside
 * the domain layer — notably `@unsealed-crm/testing` — can reference it without
 * depending on the domain package. `crm` re-exports it for compatibility.
 */
export type ServiceContext = {
  workspaceId: string
  actorId: string
  role?: string
  correlationId?: string
  /**
   * The workspace's record-visibility rule, loaded on the server from
   * `workspaces.record_visibility`. Absent means `own` (fail closed).
   */
  recordVisibility?: "own" | "workspace"
}
