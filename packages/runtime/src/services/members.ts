import { getDb } from "@unsealed-crm/database"
import { listMembershipsForUser } from "@unsealed-crm/database/src/schema/auth"

/**
 * The role somebody has in a workspace right now, or null when they are not a
 * member (any more).
 *
 * Work that runs later is done with the rights its owner has THEN. So a role
 * is looked up when the job runs and never travels with the job.
 */
export async function currentRoleOf(workspaceId: string, userId: string): Promise<string | null> {
  const memberships = await listMembershipsForUser(getDb(), userId)
  const membership = memberships.find((m) => m.workspaceId === workspaceId)
  return membership ? (membership.role ?? "viewer") : null
}
