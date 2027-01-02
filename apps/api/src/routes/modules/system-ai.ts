import { zValidator } from "@hono/zod-validator"
import type { Session } from "@unsealed-crm/auth"
import { loadEnv } from "@unsealed-crm/config"
import {
  activateAiConnectionSchema,
  createAiConnectionSchema,
  createAiConnectionsService,
  createOpenAiCompatibleProbe,
  probeAiEndpointSchema,
  updateAiConnectionSchema,
  type AiConnectionsService,
} from "@unsealed-crm/crm/src/ai-connections"
import { getDb } from "@unsealed-crm/database"
import { createAiConnectionsRepository } from "@unsealed-crm/database/src/repositories/ai-connections-repository"
import { PermissionDeniedError } from "@unsealed-crm/permissions"
import { errorEnvelope, validationDetails } from "@unsealed-crm/validation"
import { Hono } from "hono"
import type { Context } from "hono"
import type { AppEnv } from "../../hono-env"
import { requireSession } from "../../middleware/auth"
import { zodToJsonSchema } from "../../openapi/zod-to-json-schema"

/**
 * System admin → AI: installation-wide OpenAI-compatible endpoints that
 * SYSTEM ADMINS switch between without a restart. The active one serves the
 * assistant, agents and conversation intelligence of every workspace
 * (`ai-runtime.ts` in `@unsealed-crm/runtime`); with none active they fall back to the AI_* env.
 *
 * System-admin only end to end (the service gates every method with
 * `requireSystemAdmin`); workspace owners/admins get 403. Keys go in, only
 * masked hints come out. Changes land in `system_audit_events`.
 */
export const basePath = "/system/ai-connections"

export type SystemAiRouteDeps = { service?: AiConnectionsService }

function defaultService(): AiConnectionsService {
  const db = getDb()
  const env = loadEnv()
  const repository = createAiConnectionsRepository()
  return createAiConnectionsService({
    store: {
      list: () => repository.list(db),
      findById: (id) => repository.findById(db, id),
      findWithKey: (id) => repository.findWithKey(db, id),
      create: (input, actorId) => repository.create(db, input, actorId),
      update: (id, patch, actorId) => repository.update(db, id, patch, actorId),
      setActive: (id, actorId) => repository.setActive(db, id, actorId),
      softDelete: (id, actorId) => repository.softDelete(db, id, actorId),
    },
    probe: createOpenAiCompatibleProbe({ userAgent: env.AI_USER_AGENT }),
    environment: {
      configured: Boolean(env.AI_API_KEY && env.AI_DEFAULT_MODEL),
      baseUrl: env.AI_BASE_URL,
      model: env.AI_DEFAULT_MODEL ?? null,
    },
    audit: async (input) => {
      await repository.writeSystemAudit(db, input)
    },
  })
}

function serviceContextOf(c: Context<AppEnv>) {
  const session = c.get("session") as Session | null
  return {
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
  const code = err instanceof Error ? (err as { code?: string }).code : undefined
  if (code === "NOT_FOUND") {
    return c.json(errorEnvelope("NOT_FOUND", (err as Error).message, requestId), 404)
  }
  if (code === "AI_CONNECTION_FAILED") {
    // Probe messages are redacted in the probe; safe to show the admin.
    return c.json(errorEnvelope(code, (err as Error).message, requestId), 502)
  }
  if (err instanceof Error && err.name === "ZodError") {
    return c.json(errorEnvelope("VALIDATION_ERROR", "Invalid request body", requestId), 400)
  }
  throw err
}

function invalidBody(c: Context, details: unknown) {
  return c.json(
    errorEnvelope(
      "VALIDATION_ERROR",
      "Invalid request body",
      c.req.header("x-request-id") ?? undefined,
      details,
    ),
    400,
  )
}

export function createRoutes(deps: SystemAiRouteDeps = {}) {
  const app = new Hono<AppEnv>()
  // Lazy: route construction must never touch the database.
  let cached: AiConnectionsService | null = deps.service ?? null
  const service = () => (cached ??= defaultService())

  app.get("/", requireSession(), async (c) => {
    try {
      return c.json({ data: await service().overview(serviceContextOf(c)) })
    } catch (err) {
      return mapError(c, err)
    }
  })

  app.post(
    "/",
    requireSession(),
    zValidator("json", createAiConnectionSchema, (result, c) => {
      if (!result.success) return invalidBody(c, validationDetails(result.error))
    }),
    async (c) => {
      try {
        const created = await service().create(serviceContextOf(c), c.req.valid("json"))
        return c.json({ data: created }, 201)
      } catch (err) {
        return mapError(c, err)
      }
    },
  )

  // Fixed paths before `/:id` so they never read as an id.
  app.post(
    "/activate",
    requireSession(),
    zValidator("json", activateAiConnectionSchema, (result, c) => {
      if (!result.success) return invalidBody(c, validationDetails(result.error))
    }),
    async (c) => {
      try {
        const active = await service().activate(serviceContextOf(c), c.req.valid("json"))
        return c.json({ data: active })
      } catch (err) {
        return mapError(c, err)
      }
    },
  )

  app.post(
    "/models",
    requireSession(),
    zValidator("json", probeAiEndpointSchema, (result, c) => {
      if (!result.success) return invalidBody(c, validationDetails(result.error))
    }),
    async (c) => {
      try {
        return c.json({
          data: await service().listModels(serviceContextOf(c), c.req.valid("json")),
        })
      } catch (err) {
        return mapError(c, err)
      }
    },
  )

  app.post(
    "/test",
    requireSession(),
    zValidator("json", probeAiEndpointSchema, (result, c) => {
      if (!result.success) return invalidBody(c, validationDetails(result.error))
    }),
    async (c) => {
      try {
        return c.json({ data: await service().test(serviceContextOf(c), c.req.valid("json")) })
      } catch (err) {
        return mapError(c, err)
      }
    },
  )

  app.patch(
    "/:id",
    requireSession(),
    zValidator("json", updateAiConnectionSchema, (result, c) => {
      if (!result.success) return invalidBody(c, validationDetails(result.error))
    }),
    async (c) => {
      try {
        const updated = await service().update(
          serviceContextOf(c),
          c.req.param("id"),
          c.req.valid("json"),
        )
        return c.json({ data: updated })
      } catch (err) {
        return mapError(c, err)
      }
    },
  )

  app.delete("/:id", requireSession(), async (c) => {
    try {
      await service().remove(serviceContextOf(c), c.req.param("id"))
      return c.body(null, 204)
    } catch (err) {
      return mapError(c, err)
    }
  })

  return app
}

export const openApiPaths = {
  "/api/v1/system/ai-connections": {
    get: { summary: "List AI connections and the active one", operationId: "listAiConnections" },
    post: {
      summary: "Save an AI connection (OpenAI-compatible endpoint, key, model)",
      operationId: "createAiConnection",
      requestBody: {
        content: { "application/json": { schema: zodToJsonSchema(createAiConnectionSchema) } },
      },
    },
  },
  "/api/v1/system/ai-connections/activate": {
    post: {
      summary: "Switch the workspace's AI connection (null = environment default)",
      operationId: "activateAiConnection",
      requestBody: {
        content: { "application/json": { schema: zodToJsonSchema(activateAiConnectionSchema) } },
      },
    },
  },
  "/api/v1/system/ai-connections/models": {
    post: {
      summary: "List the models an endpoint offers (free ones first)",
      operationId: "listAiConnectionModels",
      requestBody: {
        content: { "application/json": { schema: zodToJsonSchema(probeAiEndpointSchema) } },
      },
    },
  },
  "/api/v1/system/ai-connections/test": {
    post: {
      summary: "Send one tiny request to an endpoint + model",
      operationId: "testAiConnection",
      requestBody: {
        content: { "application/json": { schema: zodToJsonSchema(probeAiEndpointSchema) } },
      },
    },
  },
  "/api/v1/system/ai-connections/{id}": {
    patch: {
      summary: "Update an AI connection (omit apiKey to keep it)",
      operationId: "updateAiConnection",
      requestBody: {
        content: { "application/json": { schema: zodToJsonSchema(updateAiConnectionSchema) } },
      },
    },
    delete: { summary: "Delete an AI connection", operationId: "deleteAiConnection" },
  },
} as const
