import { requirePermission, requireSystemAdmin } from "@unsealed-crm/permissions"
import { aiUsagePeriod, effectiveAiTokenLimit } from "./period"
import {
  aiUsageListQuerySchema,
  aiUsageWorkspaceIdSchema,
  setAiWorkspaceLimitSchema,
} from "./schemas"
import type {
  AiUsageServiceContext,
  AiUsageServiceDeps,
  AiUsageSummary,
  AiWorkspaceUsage,
  AiWorkspaceUsageRecord,
} from "./types"

export const AI_USAGE_OBJECT = "ai_usage"

export class AiUsageWorkspaceNotFoundError extends Error {
  readonly code = "NOT_FOUND"
  constructor() {
    super("That workspace does not exist.")
    this.name = "AiUsageWorkspaceNotFoundError"
  }
}

/**
 * What a workspace used this month and how much it may use.
 *
 * Workspace admins see their own workspace's numbers. Only system admins see
 * every workspace and set an allowance: it is the installation that pays the
 * AI bill, so a workspace owner cannot raise their own limit.
 */
export function createAiUsageService(deps: AiUsageServiceDeps) {
  const now = deps.now ?? (() => new Date())
  const defaultLimitTokens = effectiveAiTokenLimit(null, deps.defaultMonthlyTokenLimit)

  function summarise(usedTokens: number, overrideTokens: number | null): AiUsageSummary {
    const period = aiUsagePeriod(now())
    const limitTokens = effectiveAiTokenLimit(overrideTokens, deps.defaultMonthlyTokenLimit)
    return {
      usedTokens,
      limitTokens,
      remainingTokens: limitTokens === null ? null : Math.max(0, limitTokens - usedTokens),
      exhausted: limitTokens !== null && usedTokens >= limitTokens,
      periodStart: period.start.toISOString(),
      resetsAt: period.resetsAt.toISOString(),
    }
  }

  function toWorkspaceUsage(record: AiWorkspaceUsageRecord): AiWorkspaceUsage {
    return {
      workspaceId: record.workspaceId,
      workspaceName: record.workspaceName,
      ...summarise(record.usedTokens, record.overrideTokens),
      overrideTokens: record.overrideTokens,
      defaultLimitTokens,
    }
  }

  async function load(workspaceId: string): Promise<AiWorkspaceUsageRecord> {
    const found = await deps.store.readWorkspace(workspaceId, aiUsagePeriod(now()).month)
    if (!found) throw new AiUsageWorkspaceNotFoundError()
    return found
  }

  /** The caller's own workspace. Workspace admins only. */
  async function getUsage(ctx: AiUsageServiceContext): Promise<AiUsageSummary> {
    requirePermission({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      role: ctx.role ?? "viewer",
      object: AI_USAGE_OBJECT,
      action: "admin",
    })
    const record = await load(ctx.workspaceId)
    return summarise(record.usedTokens, record.overrideTokens)
  }

  /** Every workspace by name. System admins only. */
  async function listWorkspaces(
    ctx: AiUsageServiceContext,
    rawQuery: unknown,
  ): Promise<{
    data: AiWorkspaceUsage[]
    pagination: { nextCursor: string | null; limit: number }
  }> {
    requireSystemAdmin({ actorId: ctx.actorId, systemRole: ctx.systemRole ?? null })
    const query = aiUsageListQuerySchema.parse(rawQuery ?? {})
    const page = await deps.store.listWorkspaces({
      month: aiUsagePeriod(now()).month,
      limit: query.limit,
      cursor: query.cursor,
      query: query.query,
    })
    return {
      data: page.data.map(toWorkspaceUsage),
      pagination: { nextCursor: page.nextCursor, limit: query.limit },
    }
  }

  /**
   * Give one workspace its own allowance (`0` = no limit), or put it back on
   * the default with `null`. Takes effect on its next provider call.
   */
  async function setWorkspaceLimit(
    ctx: AiUsageServiceContext,
    workspaceId: string,
    rawInput: unknown,
  ): Promise<AiWorkspaceUsage> {
    requireSystemAdmin({ actorId: ctx.actorId, systemRole: ctx.systemRole ?? null })
    const input = setAiWorkspaceLimitSchema.parse(rawInput)
    // An id that is not one cannot name a workspace.
    if (!aiUsageWorkspaceIdSchema.safeParse(workspaceId).success) {
      throw new AiUsageWorkspaceNotFoundError()
    }
    const before = await load(workspaceId)
    await deps.store.setLimit(workspaceId, input.monthlyTokenLimit, ctx.actorId)
    await deps.audit({
      actorId: ctx.actorId,
      action: "set_ai_limit",
      object: "workspace",
      recordId: workspaceId,
      before: { monthlyTokenLimit: before.overrideTokens },
      after: { monthlyTokenLimit: input.monthlyTokenLimit },
      correlationId: ctx.correlationId,
    })
    return toWorkspaceUsage({ ...before, overrideTokens: input.monthlyTokenLimit })
  }

  return { getUsage, listWorkspaces, setWorkspaceLimit }
}

export type AiUsageService = ReturnType<typeof createAiUsageService>
