import type { AiReportQueryPort } from "@unsealed-crm/crm/src/ai-assistant"
import type { AiActionProposalPort } from "@unsealed-crm/crm/src/ai-governance"
import type { AuditWriter } from "@unsealed-crm/crm/src/ports"
import type { SearchHitListResult } from "@unsealed-crm/crm/src/search"
import type { ServiceContext } from "@unsealed-crm/validation"
import type { McpSession } from "./auth"

/**
 * The CRM surface the MCP toolset is allowed to reach (spec 39-mcp, P0).
 *
 * `AGENTS.md` and `docs/architecture.md` both say it outright: *MCP tools
 * consume domain services, never tables.* So this package has no dependency
 * on the database package (no repository, no ORM schema, no SQL), and
 * `boundary.test.ts` asserts that from the source text. Everything the tools
 * can do arrives through the narrow ports below. A host that has the database
 * fills them in; that host is `apps/api/src/lib/mcp-runtime.ts`.
 */

/** Structural mirror of `WriteAuditInput` (no database import here). */
export type McpAuditInput = {
  workspaceId: string
  actorId?: string | null
  action: string
  object: string
  recordId?: string | null
  before?: unknown
  after?: unknown
  correlationId?: string | null
  source?: "user" | "automation" | "ai" | "integration" | "mcp"
}

/**
 * The reports query engine, exactly as the assistant's tools want it. MCP read
 * tools define no second query path: they compile an allowlisted, row-scoped
 * definition with the same code Wax uses, so no argument ever becomes SQL.
 *
 * The engine must accept the field `id` on every object. A client can only
 * propose a change to a record it can name.
 */
export type McpReportsPort = AiReportQueryPort

/** The global search domain service. `createSearchService(...)` satisfies it. */
export type McpSearchPort = {
  search(ctx: ServiceContext, query: unknown): Promise<SearchHitListResult>
}

/**
 * The propose-only half of AI governance. Deliberately this narrow type and
 * not `AiGovernanceService`: `requestAction` is the only method on it, so
 * there is no `approve` and no `apply` for an MCP tool to call, by
 * construction rather than by discipline.
 */
export type McpGovernancePort = AiActionProposalPort

/** What the limiter says about one more call. `RateLimitDecision` satisfies it. */
export type McpCallBudget = { allowed: boolean; retryAfterMs: number }

export type McpRuntime = {
  reports: McpReportsPort
  /**
   * One record as its own page shows it, or null when there is none or the
   * caller may not see it. The engine above knows only the fields reports need,
   * and a suggested change has to show the old value of every field.
   */
  readRecord(
    ctx: ServiceContext,
    objectType: string,
    recordId: string,
  ): Promise<Record<string, unknown> | null>
  /** Whether this person belongs to the workspace. */
  isMember(workspaceId: string, userId: string): Promise<boolean>
  search: McpSearchPort
  governance: McpGovernancePort
  /** Every tool call writes one row through here. See `tools.ts`. */
  audit: AuditWriter<McpAuditInput>
  /** The row of a call that failed anyway could not be written. */
  onAuditFailure(err: unknown): void
  /**
   * Counts one call against the caller's budget. Per call and not per request,
   * because one request may carry a batch of a hundred calls.
   */
  takeCall(caller: McpSession): Promise<McpCallBudget>
  /**
   * Object types an approved proposal can really be applied to. Only these are
   * offered, because others would fail after somebody took the time to approve.
   */
  changeableObjects: readonly string[]
  /** Where people approve proposals, for the assistant to pass on. */
  approvalsUrl: string
}
