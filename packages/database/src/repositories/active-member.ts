import { and, eq, inArray, isNull } from "drizzle-orm"
import type { Database } from "../client"
import { memberships, users } from "../schema/core"

/**
 * The role a person has in a workspace right now, or null when they are not
 * an active member: never were one, were deactivated, or their account is
 * gone. What somebody left behind (a booking link, an API key) asks this
 * before it goes on working in their name.
 */
export async function findActiveMemberRole(
  db: Database,
  workspaceId: string,
  userId: string,
): Promise<string | null> {
  const rows = await db
    .select({ role: memberships.role })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(
        eq(memberships.workspaceId, workspaceId),
        eq(memberships.userId, userId),
        isNull(memberships.deletedAt),
        isNull(users.deletedAt),
      ),
    )
    .limit(1)
  return rows[0]?.role ?? null
}

/** The same for several people at once, by user id. Who is not an active member is missing. */
export async function findActiveMemberRoles(
  db: Database,
  workspaceId: string,
  userIds: string[],
): Promise<Map<string, string>> {
  if (userIds.length === 0) return new Map()
  const rows = await db
    .select({ userId: memberships.userId, role: memberships.role })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(
      and(
        eq(memberships.workspaceId, workspaceId),
        inArray(memberships.userId, [...new Set(userIds)]),
        isNull(memberships.deletedAt),
        isNull(users.deletedAt),
      ),
    )
  return new Map(rows.map((row) => [row.userId, row.role]))
}
