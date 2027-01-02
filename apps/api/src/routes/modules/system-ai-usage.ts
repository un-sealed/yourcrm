import { zValidator } from "../../lib/validator"
import type { Session } from "@unsealed-crm/auth"
import {
  aiUsageListQuerySchema,
  setAiWorkspaceLimitSchema,
  type AiUsageService,
} from "@unsealed-crm/crm/src/ai-usage"
import { PermissionDeniedError } from "@unsealed-crm/permissions"
import { errorEnvelope } from "@unsealed-crm/validation"
import { Hono } from "hono"
import type { Context } from "hono"
import type { AppEnv } from "../../hono-env"
import { createDefaultAiUsageService } from "../../lib/ai-usage"
import { rejectInvalid } from "../../lib/validation-hook"
import { requireSession } from "../../middleware/auth"
import { zodToJsonSchema } from "../../openapi/zod-to-json-schema"

/**
 * System admin → AI: what every workspace used this month, and its allowance.
 * The installation pays for AI, so only system admins set one; workspace
 * owners and admins get 403 (the service gates every method). Changes land in
 * `system_audit_events`.
 */
export const basePath = "/system/ai-usage"

export type SystemAiUsageRouteDeps = { service?: AiUsageService }

function serviceContextOf(c: Context<AppEnv>) {
  const session = c.get("session") as Session | null
  return {
    workspaceId: session?.workspaceId ?? "",
    actorId: session?.user.id ?? "",
    systemRole: session?.user.systemRole ?? null,
    correlationId: c.get("requestId") as string | undefined,
  }
}

function mapError(c: Context<AppEnv>, err: unknown) {
  const requestId = c.get("requestId") as string | undefined
  if (err instanceof PermissionDeniedError) {
    return c.json(errorEnvelope("FORBIDDEN", err.message, requestId), 403)
  }
  if (err instanceof Error && (err as { code?: string }).code === "NOT_FOUND") {
    return c.json(errorEnvelope("NOT_FOUND", err.message, requestId), 404)
  }
  throw err
}

export function createRoutes(deps: SystemAiUsageRouteDeps = {}) {
  const app = new Hono<AppEnv>()
  // Lazy: route construction must never touch the database.
  let cached = deps.service ?? null
  const service = () => (cached ??= createDefaultAiUsageService())

  app.get(
    "/",
    requireSession(),
    zValidator("query", aiUsageListQuerySchema, rejectInvalid("Invalid query parameters")),
    async (c) => {
      try {
        return c.json(await service().listWorkspaces(serviceContextOf(c), c.req.valid("query")))
      } catch (err) {
        return mapError(c, err)
      }
    },
  )

  app.put(
    "/:workspaceId",
    requireSession(),
    zValidator("json", setAiWorkspaceLimitSchema, rejectInvalid("Invalid request body")),
    async (c) => {
      try {
        const usage = await service().setWorkspaceLimit(
          serviceContextOf(c),
          c.req.param("workspaceId"),
          c.req.valid("json"),
        )
        return c.json({ data: usage })
      } catch (err) {
        return mapError(c, err)
      }
    },
  )

  return app
}

export const openApiPaths = {
  "/api/v1/system/ai-usage": {
    get: {
      summary: "AI token usage and allowance of every workspace this month (system admins)",
      operationId: "listAiWorkspaceUsage",
    },
  },
  "/api/v1/system/ai-usage/{workspaceId}": {
    put: {
      summary:
        "Set a workspace's monthly token allowance: a number, 0 for no limit, or null for the default (system admins)",
      operationId: "setAiWorkspaceLimit",
      requestBody: {
        content: { "application/json": { schema: zodToJsonSchema(setAiWorkspaceLimitSchema) } },
      },
    },
  },
}
