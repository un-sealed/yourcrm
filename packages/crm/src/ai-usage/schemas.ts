import { paginationQuerySchema } from "@unsealed-crm/validation"
import { z } from "zod"

/** Far above any real allowance; keeps the number exact in JSON and SQL. */
const MAX_TOKEN_LIMIT = 1_000_000_000_000

/** `null` puts the workspace back on the default, `0` lifts the limit. */
export const setAiWorkspaceLimitSchema = z.object({
  monthlyTokenLimit: z.number().int().min(0).max(MAX_TOKEN_LIMIT).nullable(),
})

export type SetAiWorkspaceLimitInput = z.infer<typeof setAiWorkspaceLimitSchema>

export const aiUsageWorkspaceIdSchema = z.string().uuid()

export const aiUsageListQuerySchema = paginationQuerySchema.pick({ limit: true }).extend({
  /** The last workspace id of the previous page. */
  cursor: z.string().uuid().optional(),
  query: z.string().trim().max(255).optional(),
})

export type AiUsageListQuery = z.infer<typeof aiUsageListQuerySchema>

/* --------------------------------- DTOs --------------------------------- */

export const aiUsageSummarySchema = z.object({
  usedTokens: z.number(),
  limitTokens: z.number().nullable(),
  remainingTokens: z.number().nullable(),
  exhausted: z.boolean(),
  periodStart: z.string(),
  resetsAt: z.string(),
})

export const aiWorkspaceUsageSchema = aiUsageSummarySchema.extend({
  workspaceId: z.string(),
  workspaceName: z.string(),
  overrideTokens: z.number().nullable(),
  defaultLimitTokens: z.number().nullable(),
})
