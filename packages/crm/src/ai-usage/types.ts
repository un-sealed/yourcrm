import type { AiCompletion } from "@unsealed-crm/ai"
import type { ServiceContext } from "../index"
import type { AuditWriter } from "../ports"

/**
 * AI spend control: what a workspace uses, how much it may use, and the one
 * gate every provider call passes.
 *
 * `@unsealed-crm/crm` has no database dependency, so this talks to the store
 * below; `apps/api` adapts `ai-usage-repository` to it and tests use an
 * in-memory fake.
 */

/** Whose work it is: the workspace's allowance pays, the person is counted. */
export type AiSpender = { workspaceId: string; actorId: string }

/**
 * The gate in front of the provider. The assistant, agents and conversation
 * intelligence REQUIRE one: a composition root that forgets it does not
 * compile, so there is no unmetered path.
 */
export type AiSpendGuard = {
  /**
   * Call once when a PERSON starts something (a question, an analysis, a
   * manual run), before anything is stored. Throws `AiBudgetExceededError`
   * when the month is used up and `AiRequestLimitError` when this person
   * started too much in a short time.
   */
  admit(person: AiSpender): Promise<void>
  /**
   * Run ONE provider call. Throws `AiBudgetExceededError` instead of calling
   * when the month is used up, and counts what the call used before it
   * returns or throws. A limit can therefore be passed by the calls already
   * under way when it is reached, and by no more than that.
   */
  spend(person: AiSpender, call: () => Promise<AiCompletion>): Promise<AiCompletion>
}

/** One workspace's month, as stored. */
export type AiWorkspaceUsageRecord = {
  workspaceId: string
  workspaceName: string
  usedTokens: number
  /** The workspace's own allowance; null = the installation default, 0 = no limit. */
  overrideTokens: number | null
}

/** `month` is the first day of a UTC calendar month, `YYYY-MM-01`. */
export type AiUsageStore = {
  readWorkspace(workspaceId: string, month: string): Promise<AiWorkspaceUsageRecord | null>
  listWorkspaces(opts: {
    month: string
    limit: number
    cursor?: string
    query?: string
  }): Promise<{ data: AiWorkspaceUsageRecord[]; nextCursor: string | null }>
  addTokens(input: AiSpender & { month: string; tokens: number }): Promise<void>
  /** Count one request and return the count in the current window, this one included. */
  countRequest(
    input: AiSpender & { month: string; windowSeconds: number },
  ): Promise<{ count: number; secondsLeft: number }>
  setLimit(workspaceId: string, monthlyTokenLimit: number | null, actorId?: string): Promise<void>
}

export type AiSpendGuardDeps = {
  store: Pick<AiUsageStore, "readWorkspace" | "addTokens" | "countRequest">
  /** AI_WORKSPACE_MONTHLY_TOKEN_LIMIT. 0 = no limit. */
  defaultMonthlyTokenLimit: number
  /** What one person may start per window. Default 30 in 5 minutes. */
  requestsPerWindow?: number
  windowSeconds?: number
  now?: () => Date
}

/** What a workspace admin sees. Never a provider or model name. */
export type AiUsageSummary = {
  usedTokens: number
  /** Null = no limit. */
  limitTokens: number | null
  /** Null = no limit. Never negative. */
  remainingTokens: number | null
  exhausted: boolean
  /** ISO timestamps: start of this UTC month, and of the next one. */
  periodStart: string
  resetsAt: string
}

/** What a system admin sees per workspace. */
export type AiWorkspaceUsage = AiUsageSummary & {
  workspaceId: string
  workspaceName: string
  /** The workspace's own allowance; null = the default applies, 0 = no limit. */
  overrideTokens: number | null
  /** The installation default; null = no limit. */
  defaultLimitTokens: number | null
}

export type AiUsageServiceContext = ServiceContext & {
  /** From the session. Only `system_admin` may see other workspaces or set limits. */
  systemRole?: string | null
}

export type AiUsageServiceDeps = {
  store: Pick<AiUsageStore, "readWorkspace" | "listWorkspaces" | "setLimit">
  defaultMonthlyTokenLimit: number
  /** System audit trail (`system_audit_events`): limits are set from outside the workspace. */
  audit: AuditWriter<{
    actorId?: string
    action: string
    object: string
    recordId?: string
    before?: unknown
    after?: unknown
    correlationId?: string
  }>
  now?: () => Date
}
