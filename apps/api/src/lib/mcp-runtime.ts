import type { McpRuntime } from "@unsealed-crm/mcp"
import { getDb, listMembershipsForUser, writeAudit } from "@unsealed-crm/database"
import {
  createReportsRepository,
  describeReportObjects,
  type ReportExecutionRequest,
  type ReportRowScope,
} from "@unsealed-crm/database/src/repositories/reports-repository"
import { captureException } from "@unsealed-crm/observability"
import { getEnv } from "../env"
import {
  AI_APPLIABLE_OBJECTS,
  createDefaultAiGovernanceService,
  readAiAppliableRecord,
} from "../routes/modules/ai-governance"
import { createDefaultSearchService } from "../routes/modules/search"
import { createRateLimiter } from "./rate-limit"

/**
 * The CRM behind the MCP tools: the very services the web app uses, so a rule
 * changed there holds here as well. `packages/mcp` names the ports and must not
 * know the database; this file is where the two meet.
 */
export function createMcpRuntime(): McpRuntime {
  const db = getDb()
  const reports = createReportsRepository()
  const calls = createRateLimiter("mcpCall")

  return {
    reports: {
      describeObjects: () => describeReportObjects(),
      execute: (workspaceId, request, scope) =>
        reports.execute(
          db,
          workspaceId,
          request as unknown as ReportExecutionRequest,
          scope as ReportRowScope,
        ),
    },
    readRecord: readAiAppliableRecord,
    isMember: async (workspaceId, userId) =>
      (await listMembershipsForUser(db, userId)).some((m) => m.workspaceId === workspaceId),
    search: createDefaultSearchService(),
    governance: createDefaultAiGovernanceService(),
    audit: async (input) => {
      await writeAudit(db, input)
    },
    onAuditFailure: (err) => captureException(err, { msg: "mcp_audit_failed" }),
    // By key and not by person: one runaway assistant must not stop another.
    takeCall: (caller) => calls.consume(caller.clientId),
    changeableObjects: AI_APPLIABLE_OBJECTS,
    approvalsUrl: new URL("/app/ai/governance", getEnv().APP_URL).href,
  }
}
