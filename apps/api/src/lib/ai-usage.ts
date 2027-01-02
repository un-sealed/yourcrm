import { loadEnv } from "@unsealed-crm/config"
import { createAiUsageService, type AiUsageService } from "@unsealed-crm/crm/src/ai-usage"
import { getDb } from "@unsealed-crm/database"
import { createAiConnectionsRepository } from "@unsealed-crm/database/src/repositories/ai-connections-repository"
import { createAiUsageStore } from "@unsealed-crm/runtime/src/services/ai-runtime"

/** Shared by the workspace's own view and the system admin's. */
export function createDefaultAiUsageService(): AiUsageService {
  const system = createAiConnectionsRepository()
  return createAiUsageService({
    store: createAiUsageStore(),
    defaultMonthlyTokenLimit: loadEnv().AI_WORKSPACE_MONTHLY_TOKEN_LIMIT,
    audit: async (input) => {
      await system.writeSystemAudit(getDb(), input)
    },
  })
}
