import { zValidator } from "@hono/zod-validator"
import { roleInWorkspace, type Session } from "@unsealed-crm/auth"
import {
  createWhatsAppConsoleProvider,
  createWhatsAppService,
  createWhatsAppConversationSchema,
  createWhatsAppTemplateSchema,
  sendWhatsAppMessageSchema,
  updateWhatsAppConversationSchema,
  whatsAppConversationQuerySchema,
  whatsAppConversationSchema,
  whatsAppMessageQuerySchema,
  whatsAppMessageSchema,
  WhatsAppNotConnectedError,
  whatsAppTemplateSchema,
  type WhatsAppProviderAdapter,
  type WhatsAppService,
} from "@unsealed-crm/crm/src/whatsapp"
import { integrationChannelReason } from "@unsealed-crm/crm/src/integrations"
import {
  defineIntegrationProvider,
  getIntegrationProviderRegistry,
  type IntegrationProvider,
} from "@unsealed-crm/integrations"
import { getDb, writeAudit } from "@unsealed-crm/database"
import { createIntegrationsRepository } from "@unsealed-crm/database/src/repositories/integrations-repository"
import {
  createWhatsAppRepository,
  type CreateWhatsAppConversationInput,
  type CreateWhatsAppMessageInput,
  type CreateWhatsAppTemplateInput,
  type UpdateWhatsAppConversationInput,
} from "@unsealed-crm/database/src/repositories/whatsapp-repository"
import { getEventBus } from "@unsealed-crm/events"
import { PermissionDeniedError } from "@unsealed-crm/permissions"
import { errorEnvelope, paginatedEnvelopeSchema, validationDetails } from "@unsealed-crm/validation"
import { Hono } from "hono"
import type { Context } from "hono"
import { z } from "zod"
import type { AppEnv } from "../../hono-env"
import { requireSession } from "../../middleware/auth"
import { zodToJsonSchema } from "../../openapi/zod-to-json-schema"

/**
 * WhatsApp module (spec 16-whatsapp, P0).
 *
 * Thin HTTP layer only — validation, session, straight into the domain
 * service (`@unsealed-crm/crm/src/whatsapp`), same layering as every other
 * module route (`people.ts` is the golden reference).
 *
 * INBOUND WEBHOOKS deliberately have NO route here. Per the integrations
 * framework contract, there is exactly one webhook endpoint in the whole
 * app — `POST /api/v1/integrations/:connectionId/webhook`, owned by
 * `./integrations.ts` — which resolves the connection's provider in the
 * connector registry and calls its `webhook.handle`.
 *
 * The only provider so far is the simulated one, which production does not
 * have. There sending refuses, and the app hides WhatsApp because
 * `GET /integrations/channels` says so.
 */

export const basePath = "/whatsapp"

const conversationEnvelope = z.object({ data: whatsAppConversationSchema.passthrough() })
const conversationListEnvelope = paginatedEnvelopeSchema(whatsAppConversationSchema.passthrough())
const messageEnvelope = z.object({ data: whatsAppMessageSchema.passthrough() })
const messageListEnvelope = paginatedEnvelopeSchema(whatsAppMessageSchema.passthrough())
const templateEnvelope = z.object({ data: whatsAppTemplateSchema.passthrough() })
const templateListEnvelope = paginatedEnvelopeSchema(whatsAppTemplateSchema.passthrough())

export type WhatsAppRouteDeps = {
  service?: WhatsAppService
}

type WhatsAppProvider = IntegrationProvider & WhatsAppProviderAdapter

/** A registered provider that can also send WhatsApp messages. */
function whatsAppProviderOf(provider: IntegrationProvider | null): WhatsAppProvider | null {
  return provider && "sendTemplate" in provider ? (provider as WhatsAppProvider) : null
}

/**
 * One service for the routes below and for the webhooks. Lazy, so that
 * importing this file never touches the database.
 */
let moduleService: WhatsAppService | null = null
const resolveModuleService = (): WhatsAppService => (moduleService ??= defaultService())

function defaultService(): WhatsAppService {
  const db = getDb()
  const repository = createWhatsAppRepository()
  const integrations = createIntegrationsRepository()
  const registry = getIntegrationProviderRegistry()

  /** The connection together with its provider; null when this server does not have that one. */
  async function findConnection(workspaceId: string, connectionId: string) {
    const row = await integrations.findConnectionById(db, workspaceId, connectionId)
    const provider = row ? whatsAppProviderOf(registry.get(row.providerId)) : null
    return row && provider ? { row, provider } : null
  }

  async function providerOf(input: { workspaceId: string; connectionId: string }) {
    const connection = await findConnection(input.workspaceId, input.connectionId)
    if (!connection) throw new WhatsAppNotConnectedError(input.connectionId)
    return connection.provider
  }

  return createWhatsAppService({
    conversations: {
      list: (workspaceId, query) => repository.listConversations(db, { workspaceId, ...query }),
      findById: (workspaceId, id) => repository.findConversationById(db, workspaceId, id),
      findOrCreate: async (workspaceId, input, actorId) => {
        // Otherwise people open a conversation in which nobody can ever write.
        // A connection in trouble is fine: messages still come in through it.
        const connectionId = String(input.connectionId)
        if (!(await findConnection(workspaceId, connectionId))) {
          throw new WhatsAppNotConnectedError(connectionId)
        }
        const { row, created } = await repository.findOrCreateConversation(
          db,
          workspaceId,
          input as unknown as CreateWhatsAppConversationInput,
          actorId,
        )
        return { record: row, created }
      },
      update: (workspaceId, id, patch, actorId) =>
        repository.updateConversation(
          db,
          workspaceId,
          id,
          patch as UpdateWhatsAppConversationInput,
          actorId,
        ),
      touchInbound: (workspaceId, conversationId, occurredAt, preview) =>
        repository.touchInbound(db, workspaceId, conversationId, occurredAt, preview),
      touchOutbound: (workspaceId, conversationId, occurredAt, preview) =>
        repository.touchOutbound(db, workspaceId, conversationId, occurredAt, preview),
      markRead: (workspaceId, conversationId) =>
        repository.markConversationRead(db, workspaceId, conversationId),
      softDelete: async (workspaceId, id, actorId) => {
        await repository.softDeleteConversation(db, workspaceId, id, actorId)
      },
    },
    messages: {
      list: (workspaceId, conversationId, opts) =>
        repository.listMessages(db, workspaceId, conversationId, opts),
      findById: (workspaceId, id) => repository.findMessageById(db, workspaceId, id),
      findByProviderMessageId: (workspaceId, providerMessageId) =>
        repository.findByProviderMessageId(db, workspaceId, providerMessageId),
      create: (workspaceId, input, actorId) =>
        repository.createMessage(db, workspaceId, input as CreateWhatsAppMessageInput, actorId),
      update: (workspaceId, id, patch) =>
        repository.updateMessageById(
          db,
          workspaceId,
          id,
          patch as {
            providerMessageId?: string | null
            status?: string
            error?: string | null
            occurredAt?: Date
          },
        ),
      recordInbound: async (workspaceId, input, actorId) => {
        const { row, created } = await repository.recordInboundMessage(
          db,
          workspaceId,
          input as CreateWhatsAppMessageInput,
          actorId,
        )
        return { record: row, created }
      },
      applyStatus: async (workspaceId, providerMessageId, status, patch) => {
        const result = await repository.applyMessageStatus(
          db,
          workspaceId,
          providerMessageId,
          status,
          patch,
        )
        return result ? { record: result.row, applied: result.applied } : null
      },
    },
    templates: {
      list: (workspaceId, opts) => repository.listTemplates(db, workspaceId, opts),
      findById: (workspaceId, id) => repository.findTemplateById(db, workspaceId, id),
      create: (workspaceId, input, actorId) =>
        repository.createTemplate(db, workspaceId, input as CreateWhatsAppTemplateInput, actorId),
    },
    connections: {
      findById: async (workspaceId, connectionId) => {
        const row = (await findConnection(workspaceId, connectionId))?.row
        if (!row) return null
        return {
          id: row.id,
          workspaceId: row.workspaceId,
          providerId: row.providerId,
          status: row.status,
          config: row.config,
        }
      },
      readSecret: (workspaceId, connectionId) =>
        integrations.readCredentialSecret(db, workspaceId, connectionId, "api_key"),
    },
    // The service talks to one provider. Which one that is depends on the
    // connection the conversation belongs to.
    provider: {
      sendText: async (input) => (await providerOf(input)).sendText(input),
      sendTemplate: async (input) => (await providerOf(input)).sendTemplate(input),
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

const STATUS_BY_CODE: Record<string, 400 | 403 | 404 | 409 | 500 | 502> = {
  NOT_FOUND: 404,
  WHATSAPP_SESSION_WINDOW_CLOSED: 409,
  TEMPLATE_NOT_APPROVED: 409,
  WHATSAPP_SEND_FAILED: 502,
}

/** WhatsApp's own rules, for whoever tried to write. The texts of the service name ids. */
const SENDING_RULES: Record<string, string> = {
  WHATSAPP_SESSION_WINDOW_CLOSED:
    "You can write freely for 24 hours after their last message. Until they write again, send an approved template.",
  TEMPLATE_NOT_APPROVED: "WhatsApp has not approved this template, so it cannot be sent.",
}

function mapError(c: Context<AppEnv>, err: unknown) {
  const requestId = c.get("requestId") as string | undefined
  const code = err instanceof Error ? (err as { code?: string }).code : undefined
  const rule = code ? SENDING_RULES[code] : undefined
  if (err instanceof PermissionDeniedError) {
    return c.json(errorEnvelope("FORBIDDEN", err.message, requestId), 403)
  }
  if (err instanceof z.ZodError) {
    return c.json(
      errorEnvelope("VALIDATION_ERROR", "Invalid request body", requestId, validationDetails(err)),
      400,
    )
  }
  // Nobody can send: the connection is gone, or its provider is one this
  // server does not have (the simulated one, in production). The caller gets
  // the same sentence `GET /integrations/channels` has for it. Without any
  // provider it replaces WhatsApp's own rules, because following them would
  // not help.
  const offered = getIntegrationProviderRegistry().byCapability("messaging.send").length > 0
  if (err instanceof WhatsAppNotConnectedError || (rule && !offered)) {
    const reason = integrationChannelReason("whatsapp", offered ? "not_connected" : "not_offered")
    return c.json(errorEnvelope("WHATSAPP_NOT_CONNECTED", reason, requestId), 409)
  }
  const status = code ? STATUS_BY_CODE[code] : undefined
  if (err instanceof Error && code && status) {
    return c.json(errorEnvelope(code, rule ?? err.message, requestId), status)
  }
  throw err
}

function invalidBody(c: Context, details: unknown, what = "Invalid request body") {
  return c.json(
    errorEnvelope("VALIDATION_ERROR", what, c.req.header("x-request-id") ?? undefined, details),
    400,
  )
}

export function createRoutes(deps: WhatsAppRouteDeps = {}) {
  const app = new Hono<AppEnv>()
  // Lazy default wiring: route construction must never touch the database —
  // registry and full-app tests mount every module without a live Postgres.
  let cached: WhatsAppService | null = deps.service ?? null
  const service = () => (cached ??= resolveModuleService())

  app.get(
    "/conversations",
    requireSession(),
    zValidator("query", whatsAppConversationQuerySchema, (result, c) => {
      if (!result.success)
        return invalidBody(c, validationDetails(result.error), "Invalid query parameters")
    }),
    async (c) => {
      try {
        return c.json(await service().listConversations(serviceContextOf(c), c.req.valid("query")))
      } catch (err) {
        return mapError(c, err)
      }
    },
  )

  app.post(
    "/conversations",
    requireSession(),
    zValidator("json", createWhatsAppConversationSchema, (result, c) => {
      if (!result.success) return invalidBody(c, validationDetails(result.error))
    }),
    async (c) => {
      try {
        const conversation = await service().createConversation(
          serviceContextOf(c),
          c.req.valid("json"),
        )
        return c.json({ data: conversation }, 201)
      } catch (err) {
        return mapError(c, err)
      }
    },
  )

  app.get("/conversations/:id", requireSession(), async (c) => {
    try {
      const conversation = await service().getConversation(serviceContextOf(c), c.req.param("id"))
      return c.json({ data: conversation })
    } catch (err) {
      return mapError(c, err)
    }
  })

  app.patch(
    "/conversations/:id",
    requireSession(),
    zValidator("json", updateWhatsAppConversationSchema, (result, c) => {
      if (!result.success) return invalidBody(c, validationDetails(result.error))
    }),
    async (c) => {
      try {
        const conversation = await service().updateConversation(
          serviceContextOf(c),
          c.req.param("id"),
          c.req.valid("json"),
        )
        return c.json({ data: conversation })
      } catch (err) {
        return mapError(c, err)
      }
    },
  )

  app.post("/conversations/:id/read", requireSession(), async (c) => {
    try {
      const conversation = await service().markConversationRead(
        serviceContextOf(c),
        c.req.param("id"),
      )
      return c.json({ data: conversation })
    } catch (err) {
      return mapError(c, err)
    }
  })

  app.get(
    "/conversations/:id/messages",
    requireSession(),
    zValidator("query", whatsAppMessageQuerySchema, (result, c) => {
      if (!result.success)
        return invalidBody(c, validationDetails(result.error), "Invalid query parameters")
    }),
    async (c) => {
      try {
        const result = await service().listMessages(
          serviceContextOf(c),
          c.req.param("id"),
          c.req.valid("query"),
        )
        return c.json(result)
      } catch (err) {
        return mapError(c, err)
      }
    },
  )

  /**
   * Send an outbound message. `kind: "text"` is rejected with
   * `WHATSAPP_SESSION_WINDOW_CLOSED` (409) outside the 24h session window —
   * the client should fall back to prompting for a template, not retry.
   */
  app.post(
    "/conversations/:id/messages",
    requireSession(),
    zValidator("json", sendWhatsAppMessageSchema, (result, c) => {
      if (!result.success) return invalidBody(c, validationDetails(result.error))
    }),
    async (c) => {
      try {
        const message = await service().sendMessage(
          serviceContextOf(c),
          c.req.param("id"),
          c.req.valid("json"),
        )
        return c.json({ data: message }, 201)
      } catch (err) {
        return mapError(c, err)
      }
    },
  )

  app.get("/templates", requireSession(), async (c) => {
    try {
      const connectionId = c.req.query("connectionId")
      const result = await service().listTemplates(serviceContextOf(c), connectionId)
      return c.json(result)
    } catch (err) {
      return mapError(c, err)
    }
  })

  app.post(
    "/templates",
    requireSession(),
    zValidator("json", createWhatsAppTemplateSchema, (result, c) => {
      if (!result.success) return invalidBody(c, validationDetails(result.error))
    }),
    async (c) => {
      try {
        const template = await service().createTemplate(serviceContextOf(c), c.req.valid("json"))
        return c.json({ data: template }, 201)
      } catch (err) {
        return mapError(c, err)
      }
    },
  )

  return app
}

export const openApiPaths = {
  "/api/v1/whatsapp/conversations": {
    get: {
      summary: "List WhatsApp conversations (cursor pagination, filters)",
      operationId: "listWhatsAppConversations",
    },
    post: {
      summary: "Open (or return the existing) conversation for a contact phone number",
      operationId: "createWhatsAppConversation",
      requestBody: {
        content: {
          "application/json": { schema: zodToJsonSchema(createWhatsAppConversationSchema) },
        },
      },
    },
  },
  "/api/v1/whatsapp/conversations/{id}": {
    get: { summary: "Get a WhatsApp conversation", operationId: "getWhatsAppConversation" },
    patch: {
      summary: "Link a conversation to a person/company or change its status",
      operationId: "updateWhatsAppConversation",
      requestBody: {
        content: {
          "application/json": { schema: zodToJsonSchema(updateWhatsAppConversationSchema) },
        },
      },
    },
  },
  "/api/v1/whatsapp/conversations/{id}/read": {
    post: { summary: "Mark a conversation read", operationId: "markWhatsAppConversationRead" },
  },
  "/api/v1/whatsapp/conversations/{id}/messages": {
    get: {
      summary: "List messages in a conversation (cursor pagination)",
      operationId: "listWhatsAppMessages",
    },
    post: {
      summary:
        "Send an outbound message (requires send_external; free text is rejected outside the 24h session window)",
      operationId: "sendWhatsAppMessage",
      requestBody: {
        content: { "application/json": { schema: zodToJsonSchema(sendWhatsAppMessageSchema) } },
      },
    },
  },
  "/api/v1/whatsapp/templates": {
    get: { summary: "List WhatsApp templates", operationId: "listWhatsAppTemplates" },
    post: {
      summary: "Register a template",
      operationId: "createWhatsAppTemplate",
      requestBody: {
        content: { "application/json": { schema: zodToJsonSchema(createWhatsAppTemplateSchema) } },
      },
    },
  },
}

export {
  conversationEnvelope,
  conversationListEnvelope,
  messageEnvelope,
  messageListEnvelope,
  templateEnvelope,
  templateListEnvelope,
}

/**
 * The catalogue, the webhook endpoint and the service above find a WhatsApp
 * provider in the connector registry, so this is where one is added. The
 * simulated provider is the only one yet, and the registry leaves it out in
 * production.
 */
function registerWhatsAppProviders(): void {
  const registry = getIntegrationProviderRegistry()
  const consoleProvider = createWhatsAppConsoleProvider({
    onInboundMessage: async (input) => {
      await resolveModuleService().ingestInboundMessage(input)
    },
    onStatusUpdate: async (input) => {
      await resolveModuleService().ingestStatusUpdate(input)
    },
  })
  // Idempotent: see `registerEmailProviders()` in `./email.ts`.
  if (!registry.has(consoleProvider.id)) {
    registry.register(defineIntegrationProvider(consoleProvider))
  }
}

registerWhatsAppProviders()
