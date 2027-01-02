import { zValidator } from "@hono/zod-validator"
import { roleInWorkspace, type Session } from "@unsealed-crm/auth"
import {
  createConsoleEmailProvider,
  createEmailProviders,
  createEmailService,
  emailAttachmentSchema,
  emailMessageSchema,
  emailParticipantSchema,
  emailThreadQuerySchema,
  emailThreadSchema,
  sendEmailMessageSchema,
  updateEmailThreadSchema,
  type EmailAuditInput,
  type EmailMessageDetail,
  type EmailProviderHandlers,
  type EmailService,
  type EmailTransportPort,
} from "@unsealed-crm/crm/src/email"
import { pickIntegrationConnection } from "@unsealed-crm/crm/src/integrations"
import { getDb, writeAudit } from "@unsealed-crm/database"
import {
  createEmailRepository,
  type CreateEmailMessageInput,
  type CreateEmailThreadInput,
  type UpdateEmailMessageInput,
  type UpdateEmailThreadInput,
} from "@unsealed-crm/database/src/repositories/email-repository"
import { createIntegrationsRepository } from "@unsealed-crm/database/src/repositories/integrations-repository"
import { getEventBus } from "@unsealed-crm/events"
import {
  defineIntegrationProvider,
  getIntegrationProviderRegistry,
} from "@unsealed-crm/integrations"
import type { IntegrationProvider } from "@unsealed-crm/integrations"
import { PermissionDeniedError } from "@unsealed-crm/permissions"
import { errorEnvelope, paginatedEnvelopeSchema, validationDetails } from "@unsealed-crm/validation"
import { Hono } from "hono"
import type { Context } from "hono"
import { z } from "zod"
import { getEnv } from "../../env"
import type { AppEnv } from "../../hono-env"
import { storageUnavailable } from "../../lib/storage"
import { requireSession } from "../../middleware/auth"
import { zodToJsonSchema } from "../../openapi/zod-to-json-schema"
import { createDefaultFilesService } from "./files"

/**
 * Email module (spec 14-email, P0). Thin HTTP layer only: zod validation at
 * the boundary, session from the auth middleware, then straight into the
 * domain service. No business logic here.
 *
 * THERE IS NO WEBHOOK ROUTE IN THIS FILE, ON PURPOSE. Inbound email and
 * delivery news arrive on the connector framework's single public endpoint,
 * `POST /api/v1/integrations/:connectionId/webhook`, which verifies the
 * signature in constant time and de-duplicates on the provider event id
 * before dispatching to the email provider's `handle()`. A second ingress
 * would be a second thing to get wrong.
 *
 * Sending requires `send_external` (enforced in the service, not here).
 */

export const basePath = "/email"

const threadEnvelope = z.object({ data: emailThreadSchema.passthrough() })
const threadListEnvelope = paginatedEnvelopeSchema(emailThreadSchema.passthrough())
const messageDetailSchema = z.object({
  message: emailMessageSchema.passthrough(),
  participants: z.array(emailParticipantSchema.passthrough()),
  attachments: z.array(emailAttachmentSchema.passthrough()),
})
const messageEnvelope = z.object({ data: messageDetailSchema })
const threadDetailEnvelope = z.object({
  data: z.object({
    thread: emailThreadSchema.passthrough(),
    messages: z.array(messageDetailSchema),
  }),
})

export type EmailRouteDeps = {
  service?: EmailService
}

/** A registered provider that can also put mail on the wire. */
function emailTransportOf(provider: IntegrationProvider | null): EmailTransportPort | null {
  return provider && "sendEmail" in provider
    ? (provider as IntegrationProvider & EmailTransportPort)
    : null
}

export type DefaultEmailServiceOptions = {
  /** Who the audit log names when a call does not say so itself. Default: `user`. */
  auditSource?: EmailAuditInput["source"]
}

/**
 * The email service over the real database, the connected providers and the
 * event bus.
 *
 * Every module of this app that sends email for a workspace takes it from
 * here. A copy of this wiring would sooner or later choose another mailbox,
 * thread differently or miss the delivery news.
 *
 * Nothing is opened before the first call, so a route module may create one
 * without touching the database at import time.
 */
export function createDefaultEmailService(options: DefaultEmailServiceOptions = {}): EmailService {
  const db = getDb()
  const repository = createEmailRepository()
  const integrations = createIntegrationsRepository()
  const registry = getIntegrationProviderRegistry()

  return createEmailService({
    // A Message-ID must be unique in the whole world, and the name of this
    // installation is what makes it so.
    messageIdDomain: new URL(getEnv().APP_URL).hostname,
    files: createDefaultFilesService(),
    threads: {
      list: (workspaceId, query) =>
        repository.searchThreads(db, {
          workspaceId,
          limit: query.limit,
          cursor: query.cursor,
          order: query.order,
          query: query.query,
          status: query.status,
          personId: query.personId,
          companyId: query.companyId,
          dealId: query.dealId,
        }),
      findById: (workspaceId, id) => repository.findThreadById(db, workspaceId, id),
      findWithMessages: (workspaceId, id) => repository.findThreadWithMessages(db, workspaceId, id),
      create: (workspaceId, input, actorId) =>
        repository.createThread(
          db,
          workspaceId,
          input as unknown as CreateEmailThreadInput,
          actorId,
        ),
      update: (workspaceId, id, patch, actorId) =>
        repository.updateThread(
          db,
          workspaceId,
          id,
          patch as unknown as UpdateEmailThreadInput,
          actorId,
        ),
      refreshCounters: (workspaceId, threadId, lastMessageAt) =>
        repository.refreshThreadCounters(db, workspaceId, threadId, lastMessageAt),
      softDelete: async (workspaceId, id, actorId) => {
        await repository.softDelete(db, workspaceId, id, actorId)
      },
      findThreadIdsByMessageIds: (workspaceId, messageIds) =>
        repository.findThreadIdsByMessageIds(db, workspaceId, messageIds),
      findThreadByMatch: (workspaceId, match) =>
        repository.findThreadByMatch(db, workspaceId, match),
    },
    messages: {
      // All or nothing: an email stored without its recipients would look
      // like one that was written to nobody, and a retry would not repair it.
      create: (workspaceId, input, actorId) =>
        db.transaction((tx) =>
          repository.createMessage(
            tx,
            workspaceId,
            input as unknown as CreateEmailMessageInput,
            actorId,
          ),
        ),
      update: (workspaceId, id, patch, actorId, onlyIfStatus) =>
        repository.updateMessage(
          db,
          workspaceId,
          id,
          patch as unknown as UpdateEmailMessageInput,
          actorId,
          onlyIfStatus,
        ),
      findById: (workspaceId, id) => repository.findMessageById(db, workspaceId, id),
      findByMessageId: (workspaceId, messageId) =>
        repository.findMessageByMessageId(db, workspaceId, messageId),
      findWithDetail: (workspaceId, id) => repository.findMessageWithDetail(db, workspaceId, id),
      attachFile: (workspaceId, attachmentId, file) =>
        repository.attachFile(db, workspaceId, attachmentId, file),
    },
    connections: {
      // When nobody names a connection it is the oldest one: connecting a
      // second account must not silently change whom everybody writes as.
      findSendable: async (workspaceId, connectionId) => {
        const senders = new Map(
          registry.byCapability("email.send").map((provider) => [provider.id, provider]),
        )
        const candidates = connectionId
          ? [await integrations.findConnectionById(db, workspaceId, connectionId)]
          : (
              await integrations.listConnections(db, {
                workspaceId,
                status: "connected",
                order: "asc",
                limit: 200,
              })
            ).data
        const used = pickIntegrationConnection(
          candidates.filter((row) => row !== null),
          senders,
        )
        return used ? { id: used.id, providerId: used.providerId, config: used.config } : null
      },
    },
    secrets: {
      // The ONE path from sealed storage to plaintext. The service hands the
      // value straight to the provider adapter and never stores it.
      readApiKey: (workspaceId, connectionId) =>
        integrations.readCredentialSecret(db, workspaceId, connectionId, "api_key"),
    },
    transports: { get: (providerId) => emailTransportOf(registry.get(providerId)) },
    audit: async (input) => {
      await writeAudit(db, { ...input, source: input.source ?? options.auditSource ?? "user" })
    },
    events: getEventBus(),
  })
}

/** One service for the routes below and for the webhooks of every email provider. */
let moduleService: EmailService | null = null
const resolveModuleService = (): EmailService => (moduleService ??= createDefaultEmailService())

/**
 * Make email connectable: put its providers into the connector registry,
 * which the integrations catalogue, the webhook endpoint and the service
 * above all read.
 *
 * It runs at import time and is the only module-scope statement in this file.
 * Building a provider is pure; the service behind its webhook handlers (and
 * therefore `getDb()`) resolves on the first delivery.
 */
function registerEmailProviders(): void {
  const registry = getIntegrationProviderRegistry()
  const handlers: EmailProviderHandlers = {
    onInboundEmail: (input) => resolveModuleService().receiveInboundEmail(input),
    onInboundFiles: (input) => resolveModuleService().receiveFiles(input),
    onDeliveryUpdate: (input) => resolveModuleService().recordDelivery(input),
  }
  const providers = [
    ...createEmailProviders({ handlers }),
    // Simulated, so the registry leaves it out in production.
    createConsoleEmailProvider({ onInboundEmail: handlers.onInboundEmail }),
  ]
  for (const provider of providers) {
    // Idempotent: a known id means the module graph was evaluated twice (hot
    // reload, a test importing this file alongside another), which is not
    // worth crashing module load over.
    if (!registry.has(provider.id)) registry.register(defineIntegrationProvider(provider))
  }
}

registerEmailProviders()

/**
 * What leaves the API: the text of an email and never its HTML. The HTML is
 * cleaned before it is stored, but it is still a stranger's markup, and no
 * client renders it (see `emailMessageSchema`).
 */
function withoutHtml(detail: EmailMessageDetail): EmailMessageDetail {
  const message = { ...detail.message }
  delete message.bodyHtml
  return { ...detail, message }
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

const STATUS_BY_CODE: Record<string, 400 | 403 | 404 | 410 | 422 | 500 | 502> = {
  NOT_FOUND: 404,
  /** An attachment whose file is gone from the storage. */
  FILE_CONTENT_MISSING: 410,
  VALIDATION_ERROR: 400,
  EMAIL_CONNECTION_UNAVAILABLE: 422,
  EMAIL_SEND_FAILED: 502,
}

function mapError(c: Context<AppEnv>, err: unknown) {
  const requestId = c.get("requestId") as string | undefined
  if (err instanceof PermissionDeniedError) {
    return c.json(errorEnvelope("FORBIDDEN", err.message, requestId), 403)
  }
  if (err instanceof z.ZodError) {
    return c.json(
      errorEnvelope("VALIDATION_ERROR", "Invalid request body", requestId, validationDetails(err)),
      400,
    )
  }
  const unavailable = storageUnavailable(c, err)
  if (unavailable) return unavailable
  if (err instanceof Error) {
    const code = (err as { code?: string }).code
    const status = code ? STATUS_BY_CODE[code] : undefined
    if (code && status) {
      // Provider-rejection reasons are already redacted by the service
      // (`redactIntegrationSecrets`) and are what a user needs to fix the
      // send, so they pass through.
      return c.json(errorEnvelope(code, err.message, requestId), status)
    }
  }
  throw err
}

/** Shared zValidator failure hook. */
function invalidBody(c: Context, details: unknown, what = "Invalid request body") {
  return c.json(
    errorEnvelope("VALIDATION_ERROR", what, c.req.header("x-request-id") ?? undefined, details),
    400,
  )
}

export function createRoutes(deps: EmailRouteDeps = {}) {
  const app = new Hono<AppEnv>()
  // Lazy default wiring: route construction must never touch the database —
  // registry and full-app tests mount every module without a live Postgres.
  let cached: EmailService | null = deps.service ?? null
  const service = () => (cached ??= resolveModuleService())

  app.get(
    "/threads",
    requireSession(),
    zValidator("query", emailThreadQuerySchema, (result, c) => {
      if (!result.success)
        return invalidBody(c, validationDetails(result.error), "Invalid query parameters")
    }),
    async (c) => {
      try {
        return c.json(await service().listThreads(serviceContextOf(c), c.req.valid("query")))
      } catch (err) {
        return mapError(c, err)
      }
    },
  )

  app.get("/threads/:id", requireSession(), async (c) => {
    try {
      const detail = await service().getThread(serviceContextOf(c), c.req.param("id"))
      return c.json({ data: { ...detail, messages: detail.messages.map(withoutHtml) } })
    } catch (err) {
      return mapError(c, err)
    }
  })

  app.patch(
    "/threads/:id",
    requireSession(),
    zValidator("json", updateEmailThreadSchema, (result, c) => {
      if (!result.success) return invalidBody(c, validationDetails(result.error))
    }),
    async (c) => {
      try {
        const thread = await service().updateThread(
          serviceContextOf(c),
          c.req.param("id"),
          c.req.valid("json"),
        )
        return c.json({ data: thread })
      } catch (err) {
        return mapError(c, err)
      }
    },
  )

  app.delete("/threads/:id", requireSession(), async (c) => {
    try {
      await service().deleteThread(serviceContextOf(c), c.req.param("id"))
      return c.json({ data: { deleted: true } })
    } catch (err) {
      return mapError(c, err)
    }
  })

  app.get("/messages/:id", requireSession(), async (c) => {
    try {
      const detail = await service().getMessage(serviceContextOf(c), c.req.param("id"))
      return c.json({ data: withoutHtml(detail) })
    } catch (err) {
      return mapError(c, err)
    }
  })

  /** Compose + send. The service gates this on `send_external`. */
  app.post(
    "/messages",
    requireSession(),
    zValidator("json", sendEmailMessageSchema, (result, c) => {
      if (!result.success) return invalidBody(c, validationDetails(result.error))
    }),
    async (c) => {
      try {
        const sent = await service().sendMessage(serviceContextOf(c), c.req.valid("json"))
        return c.json({ data: withoutHtml(sent) }, 201)
      } catch (err) {
        return mapError(c, err)
      }
    },
  )

  return app
}

export const openApiPaths = {
  "/api/v1/email/threads": {
    get: {
      summary: "List email threads (cursor pagination, search, record filters)",
      operationId: "listEmailThreads",
    },
  },
  "/api/v1/email/threads/{id}": {
    get: {
      summary: "Get an email thread with its messages, participants and attachments",
      operationId: "getEmailThread",
    },
    patch: {
      summary: "Link an email thread to a person/company/deal, rename or archive it",
      operationId: "updateEmailThread",
      requestBody: {
        content: { "application/json": { schema: zodToJsonSchema(updateEmailThreadSchema) } },
      },
    },
    delete: { summary: "Soft-delete an email thread", operationId: "deleteEmailThread" },
  },
  "/api/v1/email/messages": {
    post: {
      summary: "Send an email through the workspace's email integration (send_external)",
      operationId: "sendEmailMessage",
      requestBody: {
        content: { "application/json": { schema: zodToJsonSchema(sendEmailMessageSchema) } },
      },
    },
  },
  "/api/v1/email/messages/{id}": {
    get: {
      summary: "Get one email message with participants and attachment metadata",
      operationId: "getEmailMessage",
    },
  },
}

export { messageEnvelope, threadDetailEnvelope, threadEnvelope, threadListEnvelope }
