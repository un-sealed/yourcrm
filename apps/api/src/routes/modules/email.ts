import { zValidator } from "@hono/zod-validator"
import { roleInWorkspace, type Session } from "@unsealed-crm/auth"
import {
  emailAttachmentSchema,
  emailMessageSchema,
  emailParticipantSchema,
  emailThreadQuerySchema,
  emailThreadSchema,
  sendEmailMessageSchema,
  updateEmailThreadSchema,
  type EmailMessageDetail,
  type EmailService,
} from "@unsealed-crm/crm/src/email"
import { PermissionDeniedError } from "@unsealed-crm/permissions"
import { getEmailService, registerEmailProviders } from "@unsealed-crm/runtime/src/services/email"
import { errorEnvelope, paginatedEnvelopeSchema, validationDetails } from "@unsealed-crm/validation"
import { Hono } from "hono"
import type { Context } from "hono"
import { z } from "zod"
import type { AppEnv } from "../../hono-env"
import { storageUnavailable } from "../../lib/storage"
import { requireSession } from "../../middleware/auth"
import { zodToJsonSchema } from "../../openapi/zod-to-json-schema"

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

// The integrations catalogue and the webhook endpoint read the registry, so the
// email providers have to be in it as soon as the routes exist.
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
  const service = () => (cached ??= getEmailService())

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
