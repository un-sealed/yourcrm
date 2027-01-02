import { zValidator } from "@hono/zod-validator"
import { roleInWorkspace, type RateLimiter, type Session } from "@unsealed-crm/auth"
import {
  connectIntegrationSchema,
  createGenericWebhookIntegrationProvider,
  createIntegrationProviderCatalog,
  createIntegrationsService,
  integrationChannelsSchema,
  integrationConnectionQuerySchema,
  integrationConnectionSchema,
  integrationCredentialMetadataSchema,
  integrationProviderSummarySchema,
  integrationWebhookEventSchema,
  rotateIntegrationCredentialsSchema,
  updateIntegrationConnectionSchema,
  type IntegrationCredentialKindValue,
  type IntegrationProviderCatalogPort,
  type IntegrationProviderPort,
  type IntegrationsService,
} from "@unsealed-crm/crm/src/integrations"
import { getDb, writeAudit } from "@unsealed-crm/database"
import { createIntegrationsRepository } from "@unsealed-crm/database/src/repositories/integrations-repository"
import { getEventBus } from "@unsealed-crm/events"
import { getIntegrationProviderRegistry } from "@unsealed-crm/integrations"
import { PermissionDeniedError } from "@unsealed-crm/permissions"
import { errorEnvelope, paginatedEnvelopeSchema, validationDetails } from "@unsealed-crm/validation"
import { Hono } from "hono"
import type { Context } from "hono"
import { createMiddleware } from "hono/factory"
import { z } from "zod"
import type { AppEnv } from "../../hono-env"
import { createRateLimiter, tooManyRequests } from "../../lib/rate-limit"
import { requireSession } from "../../middleware/auth"
import { zodToJsonSchema } from "../../openapi/zod-to-json-schema"

/**
 * Integrations module (spec 31-integrations, P0).
 *
 * Two very different surfaces live here:
 *
 * - `/integrations/**` — ADMIN. Session required, and the domain service
 *   gates every method on the `admin` action, so a member gets 403 even for
 *   reads. The one exception is `GET /integrations/channels`, which tells
 *   every member whether email, calling and WhatsApp can be used and names
 *   no vendor.
 * - `POST /integrations/:connectionId/webhook` — PUBLIC. No session: the
 *   caller is the provider. Its authentication is the constant-time
 *   signature check inside the service, which runs before anything is read,
 *   written or dispatched. An unverified request gets 401 and leaves no trace.
 *
 * No response on either surface can carry a credential — the DTO schemas
 * have nowhere to put one (see `@unsealed-crm/crm/src/integrations/schemas.ts`).
 */

export const basePath = "/integrations"

const connectionEnvelope = z.object({ data: integrationConnectionSchema.passthrough() })
const connectionListEnvelope = paginatedEnvelopeSchema(integrationConnectionSchema.passthrough())
const connectionDetailEnvelope = z.object({
  data: z.object({
    connection: integrationConnectionSchema.passthrough(),
    credentials: z.array(integrationCredentialMetadataSchema.passthrough()),
    webhookEvents: z.array(integrationWebhookEventSchema.passthrough()),
    webhookPath: z.string().nullable(),
  }),
})
const providerListEnvelope = z.object({ data: z.array(integrationProviderSummarySchema) })
const channelsEnvelope = z.object({ data: integrationChannelsSchema })

export type IntegrationsRouteDeps = {
  service?: IntegrationsService
  /** Offer exactly these providers instead of everything in the registry. */
  providers?: IntegrationProviderPort[]
  checkLimiter?: RateLimiter
}

/**
 * The providers of this server are whatever is in the connector registry:
 * every module registers its own (email, calling, WhatsApp), and this one
 * brings the webhook anybody can call.
 */
function registerGenericWebhookProvider(): void {
  const registry = getIntegrationProviderRegistry()
  const provider = createGenericWebhookIntegrationProvider()
  // Idempotent: see `registerEmailProviders()` in `./email.ts`.
  if (!registry.has(provider.id)) registry.register(provider)
}

registerGenericWebhookProvider()

/** Postgres answers a comparison of a uuid column with anything else with an error. */
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

function defaultService(providers: IntegrationProviderCatalogPort): IntegrationsService {
  const db = getDb()
  const repository = createIntegrationsRepository()
  return createIntegrationsService({
    providers,
    store: {
      list: (workspaceId, query) =>
        repository.listConnections(db, {
          workspaceId,
          limit: query.limit,
          cursor: query.cursor,
          order: query.order,
          providerId: query.providerId,
          status: query.status,
        }),
      findById: (workspaceId, id) => repository.findConnectionById(db, workspaceId, id),
      // Anybody can call the webhook address with anything in the place of
      // the id. That is an unknown connection, not an error worth a log line.
      findForWebhook: async (id) =>
        UUID.test(id) ? repository.findConnectionForWebhook(db, id) : null,
      create: (workspaceId, input, actorId) =>
        repository.createConnection(
          db,
          workspaceId,
          {
            providerId: String(input.providerId),
            displayName: String(input.displayName),
            status: typeof input.status === "string" ? input.status : undefined,
            authKind: typeof input.authKind === "string" ? input.authKind : undefined,
            config: (input.config as Record<string, unknown> | undefined) ?? {},
          },
          actorId,
        ),
      update: (workspaceId, id, patch, actorId) =>
        repository.updateConnection(db, workspaceId, id, patch, actorId),
      softDelete: async (workspaceId, id, actorId) => {
        await repository.softDeleteConnection(db, workspaceId, id, actorId)
      },
    },
    credentials: {
      put: (workspaceId, input, actorId) =>
        repository.putCredential(db, workspaceId, input, actorId),
      listMetadata: (workspaceId, connectionId) =>
        repository.listCredentialMetadata(db, workspaceId, connectionId),
      readSecret: (workspaceId, connectionId, kind: IntegrationCredentialKindValue) =>
        repository.readCredentialSecret(db, workspaceId, connectionId, kind),
      delete: (workspaceId, connectionId, kind: IntegrationCredentialKindValue) =>
        repository.deleteCredential(db, workspaceId, connectionId, kind),
      deleteAll: (workspaceId, connectionId) =>
        repository.deleteCredentials(db, workspaceId, connectionId),
    },
    webhooks: {
      find: (workspaceId, connectionId, providerEventId) =>
        repository.findWebhookEvent(db, workspaceId, connectionId, providerEventId),
      record: (workspaceId, input) => repository.recordWebhookEvent(db, workspaceId, input),
      mark: async (workspaceId, id, status, patch) => {
        await repository.markWebhookEvent(db, workspaceId, id, status, patch)
      },
      list: (workspaceId, connectionId, limit) =>
        repository.listWebhookEvents(db, workspaceId, connectionId, limit),
    },
    audit: async (input) => {
      await writeAudit(db, { ...input, source: input.source ?? "user" })
    },
    events: getEventBus(),
  })
}

function serviceContextOf(c: Context<AppEnv>) {
  const session = c.get("session") as Session | null
  return {
    workspaceId: session?.workspaceId ?? "",
    actorId: session?.user.id ?? "",
    role: session ? roleInWorkspace(session) : "viewer",
    recordVisibility: session?.recordVisibility,
    correlationId: c.get("requestId") as string | undefined,
  }
}

const STATUS_BY_CODE: Record<string, 400 | 401 | 403 | 404 | 409 | 422 | 500 | 501 | 502 | 503> = {
  ALREADY_CONNECTED: 409,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  SECRET_REQUIRED: 422,
  NOT_IMPLEMENTED: 501,
  INTEGRATION_CONNECT_FAILED: 502,
  // The first delivery of the same event is still being handled. A 2xx would
  // tell the provider it is done; this one makes it ask again.
  WEBHOOK_BUSY: 503,
  WEBHOOK_NOT_SUPPORTED: 400,
  WEBHOOK_HANDLER_FAILED: 500,
  CREDENTIAL_CRYPTO_ERROR: 500,
}

function mapError(c: Context<AppEnv>, err: unknown) {
  const requestId = c.get("requestId") as string | undefined
  if (err instanceof PermissionDeniedError) {
    return c.json(errorEnvelope("FORBIDDEN", err.message, requestId), 403)
  }
  if (err instanceof z.ZodError) {
    // The body itself was checked before the service saw it. What is left are
    // the provider's settings, and a provider words each problem for the admin.
    const problems = new Set(err.issues.map((issue) => issue.message))
    return c.json(
      errorEnvelope("VALIDATION_ERROR", [...problems].join(" "), requestId, validationDetails(err)),
      400,
    )
  }
  if (err instanceof Error) {
    const code = (err as { code?: string }).code
    const status = code ? STATUS_BY_CODE[code] : undefined
    if (code && status) {
      // Provider-rejection reasons are already redacted by the service and
      // are what an admin needs to fix the connection, so they pass through.
      // Every other 5xx stays generic: internal detail is operator-only.
      const safeMessage = status < 500 || code === "INTEGRATION_CONNECT_FAILED"
      return c.json(
        errorEnvelope(code, safeMessage ? err.message : "Integration request failed", requestId),
        status,
      )
    }
  }
  throw err
}

/** Shared zValidator failure hook. `Context` stays ungenerified: the hook
 *  receives Hono's base context, not the app-typed one. */
function invalidBody(c: Context, details: unknown, what = "Invalid request body") {
  return c.json(
    errorEnvelope("VALIDATION_ERROR", what, c.req.header("x-request-id") ?? undefined, details),
    400,
  )
}

export function createRoutes(deps: IntegrationsRouteDeps = {}) {
  const app = new Hono<AppEnv>()
  // Lazy default wiring: route construction must never touch the database or
  // read ENCRYPTION_KEY — registry and full-app tests mount every module
  // without a live Postgres.
  let cached: IntegrationsService | null = deps.service ?? null
  const service = () =>
    (cached ??= defaultService(
      deps.providers
        ? createIntegrationProviderCatalog(deps.providers)
        : getIntegrationProviderRegistry(),
    ))

  // Counted per person, so that nobody can use up the tries of an admin.
  const checkLimiter = deps.checkLimiter ?? createRateLimiter("connectionCheck")
  const limitChecks = createMiddleware<AppEnv>(async (c, next) => {
    const session = c.get("session") as Session | null
    const budget = await checkLimiter.consume(session?.user.id ?? "")
    if (!budget.allowed) {
      return tooManyRequests(
        c,
        budget.retryAfterMs,
        "Too many tries in a row. Wait a few minutes and try again.",
      )
    }
    await next()
  })

  // Static paths registered before "/:id" so they are never captured as an id.
  app.get("/providers", requireSession(), async (c) => {
    try {
      return c.json({ data: await service().listProviders(serviceContextOf(c)) })
    } catch (err) {
      return mapError(c, err)
    }
  })

  /** For every member: what can be offered, and what to say where it cannot. */
  app.get("/channels", requireSession(), async (c) => {
    try {
      return c.json({ data: await service().getChannels(serviceContextOf(c)) })
    } catch (err) {
      return mapError(c, err)
    }
  })

  app.get(
    "/",
    requireSession(),
    zValidator("query", integrationConnectionQuerySchema, (result, c) => {
      if (!result.success)
        return invalidBody(c, validationDetails(result.error), "Invalid query parameters")
    }),
    async (c) => {
      try {
        return c.json(await service().listConnections(serviceContextOf(c), c.req.valid("query")))
      } catch (err) {
        return mapError(c, err)
      }
    },
  )

  app.post(
    "/",
    requireSession(),
    limitChecks,
    zValidator("json", connectIntegrationSchema, (result, c) => {
      if (!result.success) return invalidBody(c, validationDetails(result.error))
    }),
    async (c) => {
      try {
        const detail = await service().connect(serviceContextOf(c), c.req.valid("json"))
        return c.json({ data: detail }, 201)
      } catch (err) {
        return mapError(c, err)
      }
    },
  )

  app.get("/:id", requireSession(), async (c) => {
    try {
      return c.json({ data: await service().getConnection(serviceContextOf(c), c.req.param("id")) })
    } catch (err) {
      return mapError(c, err)
    }
  })

  app.patch(
    "/:id",
    requireSession(),
    limitChecks,
    zValidator("json", updateIntegrationConnectionSchema, (result, c) => {
      if (!result.success) return invalidBody(c, validationDetails(result.error))
    }),
    async (c) => {
      try {
        const connection = await service().updateConnection(
          serviceContextOf(c),
          c.req.param("id"),
          c.req.valid("json"),
        )
        return c.json({ data: connection })
      } catch (err) {
        return mapError(c, err)
      }
    },
  )

  app.post(
    "/:id/credentials",
    requireSession(),
    limitChecks,
    zValidator("json", rotateIntegrationCredentialsSchema, (result, c) => {
      if (!result.success) return invalidBody(c, validationDetails(result.error))
    }),
    async (c) => {
      try {
        const detail = await service().rotateCredentials(
          serviceContextOf(c),
          c.req.param("id"),
          c.req.valid("json"),
        )
        return c.json({ data: detail })
      } catch (err) {
        return mapError(c, err)
      }
    },
  )

  app.post("/:id/health", requireSession(), limitChecks, async (c) => {
    try {
      return c.json({ data: await service().checkHealth(serviceContextOf(c), c.req.param("id")) })
    } catch (err) {
      return mapError(c, err)
    }
  })

  app.delete("/:id", requireSession(), async (c) => {
    try {
      return c.json({ data: await service().disconnect(serviceContextOf(c), c.req.param("id")) })
    } catch (err) {
      return mapError(c, err)
    }
  })

  /**
   * Public inbound webhook. Deliberately NOT behind `requireSession()`:
   * the provider has no session, only the shared signing secret. The service
   * verifies the signature in constant time before touching anything, and an
   * unknown connection id fails identically to a bad signature so the
   * endpoint cannot be used to enumerate connections.
   */
  app.post("/:connectionId/webhook", async (c) => {
    const headers: Record<string, string> = {}
    c.req.raw.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value
    })
    try {
      const result = await service().ingestWebhook({
        connectionId: c.req.param("connectionId"),
        headers,
        rawBody: await c.req.text(),
        correlationId: c.get("requestId") as string | undefined,
      })
      return c.json({ data: result }, result.status === "duplicate" ? 200 : 202)
    } catch (err) {
      return mapError(c, err)
    }
  })

  return app
}

export const openApiPaths = {
  "/api/v1/integrations/providers": {
    get: {
      summary: "List registered integration providers (admin)",
      operationId: "listIntegrationProviders",
    },
  },
  "/api/v1/integrations/channels": {
    get: {
      summary: "Whether email, calling and WhatsApp can be used, and why not (every member)",
      operationId: "getIntegrationChannels",
      responses: {
        "200": {
          description: "Availability of each channel",
          content: { "application/json": { schema: zodToJsonSchema(channelsEnvelope) } },
        },
      },
    },
  },
  "/api/v1/integrations": {
    get: {
      summary: "List integration connections (cursor pagination, admin)",
      operationId: "listIntegrationConnections",
    },
    post: {
      summary: "Connect an API-key integration (admin)",
      operationId: "connectIntegration",
      requestBody: {
        content: { "application/json": { schema: zodToJsonSchema(connectIntegrationSchema) } },
      },
    },
  },
  "/api/v1/integrations/{id}": {
    get: {
      summary: "Get a connection with credential metadata and recent deliveries (admin)",
      operationId: "getIntegrationConnection",
    },
    patch: {
      summary: "Rename a connection or change its config (admin)",
      operationId: "updateIntegrationConnection",
      requestBody: {
        content: {
          "application/json": { schema: zodToJsonSchema(updateIntegrationConnectionSchema) },
        },
      },
    },
    delete: {
      summary: "Disconnect and revoke every stored credential (admin)",
      operationId: "disconnectIntegration",
    },
  },
  "/api/v1/integrations/{id}/credentials": {
    post: {
      summary: "Rotate the API key and/or webhook secret, with its settings (admin, write-only)",
      operationId: "rotateIntegrationCredentials",
      requestBody: {
        content: {
          "application/json": { schema: zodToJsonSchema(rotateIntegrationCredentialsSchema) },
        },
      },
    },
  },
  "/api/v1/integrations/{id}/health": {
    post: {
      summary: "Run a provider health check (admin)",
      operationId: "checkIntegrationHealth",
    },
  },
  "/api/v1/integrations/{connectionId}/webhook": {
    post: {
      summary: "Inbound provider webhook — signed (HMAC or Svix), no session, idempotent",
      operationId: "ingestIntegrationWebhook",
    },
  },
}

export {
  channelsEnvelope,
  connectionDetailEnvelope,
  connectionEnvelope,
  connectionListEnvelope,
  providerListEnvelope,
}
