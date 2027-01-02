import { zValidator } from "@hono/zod-validator"
import { roleInWorkspace, type Session } from "@unsealed-crm/auth"
import {
  appNotificationSchema,
  notificationListQuerySchema,
  notificationPreferenceSchema,
  updateNotificationPreferencesSchema,
  type NotificationsService,
} from "@unsealed-crm/crm/src/notifications"
import { PermissionDeniedError } from "@unsealed-crm/permissions"
import { getNotificationsService } from "@unsealed-crm/runtime/src/services/notifications"
import { errorEnvelope, paginatedEnvelopeSchema, validationDetails } from "@unsealed-crm/validation"
import { upgradeWebSocket } from "hono/bun"
import { Hono } from "hono"
import type { Context } from "hono"
import { z } from "zod"
import type { AppEnv } from "../../hono-env"
import { requireSession } from "../../middleware/auth"
import { zodToJsonSchema } from "../../openapi/zod-to-json-schema"
import { joinChannel, userChannel } from "../../realtime/hub"

/**
 * Notifications module (spec 43-notifications, P0).
 *
 * Thin HTTP layer only, mirroring `routes/modules/people.ts`: zod
 * validation at the boundary, session from the auth middleware, straight
 * into the domain service. Preference/quiet-hours suppression is enforced
 * inside `@unsealed-crm/crm/src/notifications` `create()` — this file never
 * re-implements it.
 *
 * LIVE UPDATES: `GET /notifications/ws` is a WebSocket that tells one person
 * about their own notifications, and about nobody else's. Messages come from
 * whichever process caused them through Redis (`@unsealed-crm/runtime`
 * `realtime.ts`), and `realtime/delivery.ts` passes them to the connections this
 * process holds. Cookies are sent along from any website, so `blockCrossSite()` in
 * `app.ts` refuses a handshake from a foreign one. Messages can get lost: a
 * client still has to ask from time to time.
 */

export const basePath = "/notifications"

const notificationEnvelope = z.object({ data: appNotificationSchema.passthrough() })
const notificationListEnvelope = paginatedEnvelopeSchema(appNotificationSchema.passthrough())
const preferencesEnvelope = z.object({ data: notificationPreferenceSchema.passthrough() })

export type NotificationsRouteDeps = {
  service?: NotificationsService
  /** For tests: how long a live connection lasts. */
  liveConnectionMs?: number
}

/**
 * A live connection is only checked when it is opened. Somebody who is signed
 * out or removed from the workspace loses theirs at once (`endConnections()`),
 * but that message can get lost too. So every connection ends after a while and
 * the browser opens the next one, which they cannot do.
 */
const LIVE_CONNECTION_MS = 15 * 60 * 1000
/** Close code for that. It means "connect again", not "something is wrong". */
export const LIVE_CONNECTION_EXPIRED = 4000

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

export function createRoutes(deps: NotificationsRouteDeps = {}) {
  const app = new Hono<AppEnv>()
  // Lazy default wiring: route construction must never touch the database —
  // registry and full-app tests mount every module without a live Postgres.
  let cached: NotificationsService | null = deps.service ?? null
  const service = () => (cached ??= getNotificationsService())

  app.get(
    "/",
    requireSession(),
    zValidator("query", notificationListQuerySchema, (result, c) => {
      if (!result.success) {
        return c.json(
          errorEnvelope(
            "VALIDATION_ERROR",
            "Invalid query parameters",
            c.req.header("x-request-id") ?? undefined,
            validationDetails(result.error),
          ),
          400,
        )
      }
    }),
    async (c) => {
      try {
        const result = await service().list(serviceContextOf(c), c.req.valid("query"))
        return c.json(result)
      } catch (err) {
        return mapError(c, err)
      }
    },
  )

  app.get("/unread-count", requireSession(), async (c) => {
    try {
      const count = await service().unreadCount(serviceContextOf(c))
      return c.json({ data: { count } })
    } catch (err) {
      return mapError(c, err)
    }
  })

  app.get("/preferences", requireSession(), async (c) => {
    try {
      const prefs = await service().getPreferences(serviceContextOf(c))
      return c.json({ data: prefs })
    } catch (err) {
      return mapError(c, err)
    }
  })

  app.put(
    "/preferences",
    requireSession(),
    zValidator("json", updateNotificationPreferencesSchema, (result, c) => {
      if (!result.success) {
        return c.json(
          errorEnvelope(
            "VALIDATION_ERROR",
            "Invalid request body",
            c.req.header("x-request-id") ?? undefined,
            validationDetails(result.error),
          ),
          400,
        )
      }
    }),
    async (c) => {
      try {
        const prefs = await service().updatePreferences(serviceContextOf(c), c.req.valid("json"))
        return c.json({ data: prefs })
      } catch (err) {
        return mapError(c, err)
      }
    },
  )

  app.post("/read-all", requireSession(), async (c) => {
    try {
      const result = await service().markAllRead(serviceContextOf(c))
      return c.json({ data: result })
    } catch (err) {
      return mapError(c, err)
    }
  })

  // Before `/:id`, which would take "ws" for the id of a notification.
  app.get(
    "/ws",
    requireSession(),
    upgradeWebSocket((c) => {
      const { workspaceId, actorId } = serviceContextOf(c)
      let leave: (() => void) | undefined
      let expiry: ReturnType<typeof setTimeout> | undefined
      return {
        onOpen(_event, ws) {
          const close = () => ws.close(LIVE_CONNECTION_EXPIRED, "connect again")
          leave = joinChannel(userChannel(workspaceId, actorId), {
            send: (data) => ws.send(data),
            close,
          })
          expiry = setTimeout(close, deps.liveConnectionMs ?? LIVE_CONNECTION_MS)
        },
        onClose() {
          leave?.()
          clearTimeout(expiry)
        },
      }
    }),
  )

  app.get("/:id", requireSession(), async (c) => {
    try {
      const found = await service().get(serviceContextOf(c), c.req.param("id"))
      return c.json({ data: found })
    } catch (err) {
      return mapError(c, err)
    }
  })

  app.post("/:id/read", requireSession(), async (c) => {
    try {
      const updated = await service().markRead(serviceContextOf(c), c.req.param("id"))
      return c.json({ data: updated })
    } catch (err) {
      return mapError(c, err)
    }
  })

  app.delete("/:id", requireSession(), async (c) => {
    try {
      await service().softDelete(serviceContextOf(c), c.req.param("id"))
      return c.json({ data: { deleted: true } })
    } catch (err) {
      return mapError(c, err)
    }
  })

  return app
}

export const openApiPaths = {
  "/api/v1/notifications": {
    get: {
      summary: "List the caller's notifications (unread-first, cursor pagination)",
      operationId: "listNotifications",
    },
  },
  "/api/v1/notifications/unread-count": {
    get: {
      summary: "Unread notification count for the bell badge",
      operationId: "unreadNotificationCount",
    },
  },
  "/api/v1/notifications/preferences": {
    get: {
      summary: "Get the caller's notification preferences",
      operationId: "getNotificationPreferences",
    },
    put: {
      summary: "Update the caller's notification preferences",
      operationId: "updateNotificationPreferences",
      requestBody: {
        content: {
          "application/json": { schema: zodToJsonSchema(updateNotificationPreferencesSchema) },
        },
      },
    },
  },
  "/api/v1/notifications/read-all": {
    post: {
      summary: "Mark every unread notification as read",
      operationId: "markAllNotificationsRead",
    },
  },
  "/api/v1/notifications/{id}": {
    get: {
      summary: "Get one notification (owner-only, 404 otherwise)",
      operationId: "getNotification",
    },
    delete: { summary: "Delete a notification", operationId: "deleteNotification" },
  },
  "/api/v1/notifications/{id}/read": {
    post: {
      summary: "Mark one notification read (idempotent)",
      operationId: "markNotificationRead",
    },
  },
}

export { notificationEnvelope, notificationListEnvelope, preferencesEnvelope }
