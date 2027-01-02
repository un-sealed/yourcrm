import { roleInWorkspace, type Session } from "@unsealed-crm/auth"
import { type AiUsageService } from "@unsealed-crm/crm/src/ai-usage"
import { PermissionDeniedError } from "@unsealed-crm/permissions"
import { errorEnvelope } from "@unsealed-crm/validation"
import { Hono } from "hono"
import type { AppEnv } from "../../hono-env"
import { createDefaultAiUsageService } from "../../lib/ai-usage"
import { requireSession } from "../../middleware/auth"

/**
 * What the caller's workspace used of its monthly Wax allowance. Workspace
 * owners and admins only, and never with a provider or model name.
 */
export const basePath = "/ai/usage"

export type AiUsageRouteDeps = { service?: AiUsageService }

export function createRoutes(deps: AiUsageRouteDeps = {}) {
  const app = new Hono<AppEnv>()
  // Lazy: route construction must never touch the database.
  let cached = deps.service ?? null
  const service = () => (cached ??= createDefaultAiUsageService())

  app.get("/", requireSession(), async (c) => {
    const session = c.get("session") as Session
    try {
      const usage = await service().getUsage({
        workspaceId: session.workspaceId ?? "",
        actorId: session.user.id,
        role: roleInWorkspace(session),
        correlationId: c.get("requestId"),
      })
      return c.json({ data: usage })
    } catch (err) {
      if (err instanceof PermissionDeniedError) {
        return c.json(errorEnvelope("FORBIDDEN", err.message, c.get("requestId")), 403)
      }
      throw err
    }
  })

  return app
}

export const openApiPaths = {
  "/api/v1/ai/usage": {
    get: {
      summary:
        "This month's AI token usage and allowance of the workspace (workspace admins). limitTokens is null when there is no limit",
      operationId: "getAiUsage",
    },
  },
}
