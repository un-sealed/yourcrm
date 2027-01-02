import { and, asc, eq, gt, ilike, isNull, or, sql, type SQL } from "drizzle-orm"
import type { Database } from "../client"
import { AI_USAGE_UNKNOWN_ACTOR, aiUsage, aiWorkspaceLimits } from "../schema/ai-usage"
import { workspaces } from "../schema/core"

/**
 * AI usage repository: the monthly token meter and the per-workspace
 * allowance. Tables in `schema/ai-usage.ts`, migration `0450_ai_usage.sql`.
 *
 * Every write is ONE statement, so concurrent provider calls, API processes
 * and workers can never lose an update or read a stale count first.
 *
 * `month` is always the first day of a UTC month (`YYYY-MM-01`); the domain
 * service owns the clock.
 */

export type AiUsagePersonKey = {
  workspaceId: string
  month: string
  /** Null when nobody can be named. */
  actorId: string | null
}

/** One workspace's month, as the allowance check and the admin list read it. */
export type AiWorkspaceUsage = {
  workspaceId: string
  workspaceName: string
  usedTokens: number
  /** The workspace's own allowance. Null = the installation default applies. */
  overrideTokens: number | null
}

const MAX_PAGE = 200

function key(input: AiUsagePersonKey) {
  return {
    workspaceId: input.workspaceId,
    month: input.month,
    actorId: input.actorId ?? AI_USAGE_UNKNOWN_ACTOR,
  }
}

/** Every workspace with its total for `month` and its own allowance, if any. */
function usageByWorkspace(month: string) {
  return {
    workspaceId: workspaces.id,
    workspaceName: workspaces.name,
    // A subquery per workspace, not a join: one short primary-key range each.
    usedTokens: sql<string>`(
      SELECT COALESCE(SUM(${aiUsage.usedTokens}), 0) FROM ${aiUsage}
      WHERE ${aiUsage.workspaceId} = ${workspaces.id} AND ${aiUsage.month} = ${month}
    )`,
    overrideTokens: aiWorkspaceLimits.monthlyTokenLimit,
  }
}

export function createAiUsageRepository() {
  const conflictTarget = [aiUsage.workspaceId, aiUsage.month, aiUsage.actorId]

  return {
    /** Null when there is no such workspace. */
    async readWorkspace(
      db: Database,
      workspaceId: string,
      month: string,
    ): Promise<AiWorkspaceUsage | null> {
      const rows = await db
        .select(usageByWorkspace(month))
        .from(workspaces)
        .leftJoin(aiWorkspaceLimits, eq(aiWorkspaceLimits.workspaceId, workspaces.id))
        .where(and(eq(workspaces.id, workspaceId), isNull(workspaces.deletedAt)))
        .limit(1)
      const row = rows[0]
      return row ? { ...row, usedTokens: Number(row.usedTokens) } : null
    },

    /** Workspaces by name, for system admins. `cursor` is the last id seen. */
    async listWorkspaces(
      db: Database,
      opts: { month: string; limit: number; cursor?: string; query?: string },
    ): Promise<{ data: AiWorkspaceUsage[]; nextCursor: string | null }> {
      const limit = Math.min(Math.max(opts.limit, 1), MAX_PAGE)
      const where: SQL[] = [isNull(workspaces.deletedAt)]
      if (opts.query !== undefined && opts.query !== "") {
        where.push(ilike(workspaces.name, `%${opts.query}%`))
      }
      if (opts.cursor !== undefined) {
        const last = db
          .select({ name: workspaces.name })
          .from(workspaces)
          .where(eq(workspaces.id, opts.cursor))
        const after = or(
          gt(workspaces.name, sql`(${last})`),
          and(eq(workspaces.name, sql`(${last})`), gt(workspaces.id, opts.cursor)),
        )
        if (after) where.push(after)
      }
      const rows = await db
        .select(usageByWorkspace(opts.month))
        .from(workspaces)
        .leftJoin(aiWorkspaceLimits, eq(aiWorkspaceLimits.workspaceId, workspaces.id))
        .where(and(...where))
        .orderBy(asc(workspaces.name), asc(workspaces.id))
        .limit(limit + 1)
      const page = rows.slice(0, limit)
      return {
        data: page.map((row) => ({ ...row, usedTokens: Number(row.usedTokens) })),
        nextCursor: rows.length > limit ? (page.at(-1)?.workspaceId ?? null) : null,
      }
    },

    /** Count what one provider call used. */
    async addTokens(db: Database, input: AiUsagePersonKey & { tokens: number }): Promise<void> {
      const tokens = Math.max(0, Math.round(input.tokens))
      if (tokens === 0) return
      await db
        .insert(aiUsage)
        .values({ ...key(input), usedTokens: tokens })
        .onConflictDoUpdate({
          target: conflictTarget,
          set: { usedTokens: sql`${aiUsage.usedTokens} + ${tokens}`, updatedAt: sql`NOW()` },
        })
    },

    /**
     * Count one thing a person started and return how many they have started
     * in the current window, this one included. The database clock decides, so
     * that API processes with skewed clocks agree.
     */
    async countRequest(
      db: Database,
      input: AiUsagePersonKey & { windowSeconds: number },
    ): Promise<{ count: number; secondsLeft: number }> {
      const length = sql`${input.windowSeconds} * INTERVAL '1 second'`
      const expired = sql`(${aiUsage.windowStartedAt} IS NULL OR ${aiUsage.windowStartedAt} + ${length} <= NOW())`
      const rows = await db
        .insert(aiUsage)
        .values({ ...key(input), windowStartedAt: sql`NOW()`, windowRequests: 1 })
        .onConflictDoUpdate({
          target: conflictTarget,
          set: {
            windowRequests: sql`CASE WHEN ${expired} THEN 1 ELSE ${aiUsage.windowRequests} + 1 END`,
            windowStartedAt: sql`CASE WHEN ${expired} THEN NOW() ELSE ${aiUsage.windowStartedAt} END`,
            updatedAt: sql`NOW()`,
          },
        })
        .returning({
          count: aiUsage.windowRequests,
          secondsLeft: sql<string>`CEIL(EXTRACT(EPOCH FROM ${aiUsage.windowStartedAt} + ${length} - NOW()))`,
        })
      const row = rows[0]
      if (!row) throw new Error("ai_usage.countRequest: upsert returned no row")
      // Another request may have opened the window a moment after this one
      // began, which would put its end just past a full window from here.
      const secondsLeft = Math.min(input.windowSeconds, Math.max(1, Number(row.secondsLeft)))
      return { count: row.count, secondsLeft }
    },

    /** Set a workspace's own allowance; null puts it back on the default. */
    async setLimit(
      db: Database,
      workspaceId: string,
      monthlyTokenLimit: number | null,
      actorId?: string,
    ): Promise<void> {
      if (monthlyTokenLimit === null) {
        await db.delete(aiWorkspaceLimits).where(eq(aiWorkspaceLimits.workspaceId, workspaceId))
        return
      }
      const changed = { monthlyTokenLimit, updatedBy: actorId ?? null }
      await db
        .insert(aiWorkspaceLimits)
        .values({ workspaceId, ...changed })
        .onConflictDoUpdate({
          target: aiWorkspaceLimits.workspaceId,
          set: { ...changed, updatedAt: sql`NOW()` },
        })
    },
  }
}

export type AiUsageRepository = ReturnType<typeof createAiUsageRepository>
