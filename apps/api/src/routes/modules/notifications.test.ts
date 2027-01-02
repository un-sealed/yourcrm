import { beforeEach, describe, expect, test } from "bun:test"
import type { Session } from "@unsealed-crm/auth"
import {
  createNotificationsService,
  type NotificationsService,
} from "@unsealed-crm/crm/src/notifications"
import type {
  AppNotification,
  NotificationPreferenceRecord,
  NotificationPreferencesStore,
  NotificationsStore,
} from "@unsealed-crm/crm/src/notifications"
import {
  createApiClient,
  createStore,
  makeBaseRecord,
  makeServiceContext,
  makeSession,
  nextId,
} from "@unsealed-crm/testing"
import type { BaseRecord } from "@unsealed-crm/validation"
import { Hono } from "hono"
import { websocket } from "hono/bun"
import type { AppEnv } from "../../hono-env"
import {
  channelSize,
  disconnectUser,
  publishToChannel,
  resetRealtimeHub,
  userChannel,
} from "../../realtime/hub"
import { createRoutes, LIVE_CONNECTION_EXPIRED } from "./notifications"

type StoredNotification = BaseRecord & {
  userId: string
  type: string
  title: string
  body: string | null
  readAt: string | null
}

function asNotification(row: StoredNotification): AppNotification {
  return row as unknown as AppNotification
}

/** Real domain service over a hermetic in-memory store, mirroring `routes/modules/people.test.ts`. */
function makeFakeService() {
  const rows = createStore<StoredNotification>()
  const prefs = new Map<string, NotificationPreferenceRecord>()

  const store: NotificationsStore = {
    list: async (workspaceId, userId, query) => {
      const all = rows.list(workspaceId).filter((r) => r.userId === userId)
      const limit = query.limit ?? 25
      const data = all.slice(0, limit)
      return {
        data: data.map(asNotification),
        pagination: {
          nextCursor: all.length > limit ? (data[data.length - 1]?.id ?? null) : null,
          limit,
        },
      }
    },
    countUnread: async (workspaceId, userId) =>
      rows.list(workspaceId).filter((r) => r.userId === userId && r.readAt === null).length,
    findById: async (workspaceId, userId, id) => {
      const row = rows.get(id, workspaceId)
      return row && row.userId === userId ? asNotification(row) : null
    },
    create: async (workspaceId, input, actorId) =>
      asNotification(
        rows.insert({
          ...makeBaseRecord({ workspaceId }),
          userId: input.userId,
          type: input.type,
          title: input.title,
          body: input.body ?? null,
          readAt: null,
          ...(actorId === undefined ? {} : { createdBy: actorId, updatedBy: actorId }),
        }),
      ),
    markRead: async (workspaceId, userId, id) => {
      const row = rows.get(id, workspaceId)
      if (!row || row.userId !== userId) return null
      const readAt = row.readAt ?? new Date().toISOString()
      const updated = rows.update(id, workspaceId, { readAt } as Partial<StoredNotification>)
      return updated ? asNotification(updated) : null
    },
    markAllRead: async (workspaceId, userId) => {
      const unread = rows.list(workspaceId).filter((r) => r.userId === userId && r.readAt === null)
      const readAt = new Date().toISOString()
      for (const row of unread)
        rows.update(row.id, workspaceId, { readAt } as Partial<StoredNotification>)
      return { updated: unread.length }
    },
    softDelete: async (workspaceId, userId, id) => {
      const row = rows.get(id, workspaceId)
      if (row && row.userId === userId) rows.remove(id, workspaceId)
    },
  }

  const preferencesStore: NotificationPreferencesStore = {
    get: async (workspaceId, userId) => prefs.get(`${workspaceId}:${userId}`) ?? null,
    upsert: async (workspaceId, userId, patch) => {
      const key = `${workspaceId}:${userId}`
      const existing = prefs.get(key)
      const merged: NotificationPreferenceRecord = {
        id: existing?.id ?? nextId("pref"),
        workspaceId,
        userId,
        categories: { ...(existing?.categories ?? {}), ...(patch.categories ?? {}) },
        quietHoursEnabled: patch.quietHoursEnabled ?? existing?.quietHoursEnabled ?? false,
        quietHoursStart:
          patch.quietHoursStart !== undefined
            ? patch.quietHoursStart
            : (existing?.quietHoursStart ?? null),
        quietHoursEnd:
          patch.quietHoursEnd !== undefined
            ? patch.quietHoursEnd
            : (existing?.quietHoursEnd ?? null),
        timezone: patch.timezone ?? existing?.timezone ?? "UTC",
      }
      prefs.set(key, merged)
      return merged
    },
  }

  return createNotificationsService({ store, preferencesStore, audit: async () => undefined })
}

function makeTestApp(session: { current: Session | null }, service: NotificationsService) {
  const app = new Hono<AppEnv>()
  app.use("*", async (c, next) => {
    c.set("session", session.current)
    await next()
  })
  app.route("/api/v1/notifications", createRoutes({ service }))
  return app
}

describe("api/notifications", () => {
  let session: { current: Session | null }
  let service: NotificationsService
  let ctx: ReturnType<typeof makeServiceContext>

  beforeEach(() => {
    const owner = makeSession({ role: "owner" })
    ctx = makeServiceContext({ session: owner })
    session = { current: owner }
    service = makeFakeService()
  })

  async function seed(title: string) {
    const created = await service.create(ctx, { userId: ctx.actorId, type: "general", title })
    if (!created) throw new Error("seed: notification was unexpectedly suppressed")
    return created
  }

  test("unauthenticated requests get UNAUTHORIZED", async () => {
    session.current = null
    const api = createApiClient({ app: makeTestApp(session, service) })
    const res = await api.get("/api/v1/notifications")
    expect(res.status).toBe(401)
    res.expectError("UNAUTHORIZED")
  })

  test("list returns the cursor pagination envelope, own notifications only", async () => {
    await service.create(ctx, { userId: ctx.actorId, type: "general", title: "Mine" })
    const api = createApiClient({ app: makeTestApp(session, service) })
    const res = await api.get("/api/v1/notifications")
    expect(res.status).toBe(200)
    const body = res.expectSuccess()
    expect(body.data).toHaveLength(1)
    expect(body.pagination).toEqual({ nextCursor: null, limit: 25 })
  })

  test("get returns the notification; unknown id is NOT_FOUND", async () => {
    const created = await seed("Mine")
    const api = createApiClient({ app: makeTestApp(session, service) })
    const ok = await api.get(`/api/v1/notifications/${created.id}`)
    expect(ok.status).toBe(200)
    expect((ok.expectSuccess().data as { id: string }).id).toBe(created.id)
    const missing = await api.get("/api/v1/notifications/does-not-exist")
    expect(missing.status).toBe(404)
    missing.expectError("NOT_FOUND")
  })

  test("cross-user get is NOT_FOUND, never another user's data (property: own notifications only)", async () => {
    const created = await seed("Owner's")
    const other = makeSession({ role: "admin", workspaceId: ctx.workspaceId })
    const api = createApiClient({ app: makeTestApp({ current: other }, service) })
    const res = await api.get(`/api/v1/notifications/${created.id}`)
    expect(res.status).toBe(404)
    res.expectError("NOT_FOUND")
  })

  test("unread-count reflects unread rows only", async () => {
    const a = await seed("A")
    await seed("B")
    const api = createApiClient({ app: makeTestApp(session, service) })
    const before = await api.get("/api/v1/notifications/unread-count")
    expect((before.expectSuccess().data as { count: number }).count).toBe(2)
    await api.post(`/api/v1/notifications/${a.id}/read`)
    const after = await api.get("/api/v1/notifications/unread-count")
    expect((after.expectSuccess().data as { count: number }).count).toBe(1)
  })

  test("mark read is idempotent over HTTP", async () => {
    const created = await seed("A")
    const api = createApiClient({ app: makeTestApp(session, service) })
    const first = await api.post(`/api/v1/notifications/${created.id}/read`)
    expect(first.status).toBe(200)
    const firstReadAt = (first.expectSuccess().data as { readAt: string }).readAt
    const second = await api.post(`/api/v1/notifications/${created.id}/read`)
    expect(second.status).toBe(200)
    expect((second.expectSuccess().data as { readAt: string }).readAt).toBe(firstReadAt)
  })

  test("read-all marks every unread notification", async () => {
    await seed("A")
    await seed("B")
    const api = createApiClient({ app: makeTestApp(session, service) })
    const res = await api.post("/api/v1/notifications/read-all")
    expect(res.status).toBe(200)
    expect((res.expectSuccess().data as { updated: number }).updated).toBe(2)
  })

  test("delete removes the notification", async () => {
    const created = await seed("A")
    const api = createApiClient({ app: makeTestApp(session, service) })
    const res = await api.delete(`/api/v1/notifications/${created.id}`)
    expect(res.status).toBe(200)
    const gone = await api.get(`/api/v1/notifications/${created.id}`)
    expect(gone.status).toBe(404)
  })

  test("viewer mark-read/delete is FORBIDDEN (service denial maps to 403)", async () => {
    const created = await seed("A")
    session.current = makeSession({
      role: "viewer",
      workspaceId: ctx.workspaceId,
      userId: ctx.actorId,
    })
    const api = createApiClient({ app: makeTestApp(session, service) })
    const readRes = await api.post(`/api/v1/notifications/${created.id}/read`)
    expect(readRes.status).toBe(403)
    readRes.expectError("FORBIDDEN")
    const deleteRes = await api.delete(`/api/v1/notifications/${created.id}`)
    expect(deleteRes.status).toBe(403)
  })

  test("preferences: default GET is null, PUT validates and round-trips", async () => {
    const api = createApiClient({ app: makeTestApp(session, service) })
    const before = await api.get("/api/v1/notifications/preferences")
    expect(before.status).toBe(200)
    expect(before.expectSuccess().data).toBeNull()

    const badBody = await api.put("/api/v1/notifications/preferences", {})
    expect(badBody.status).toBe(400)
    badBody.expectError("VALIDATION_ERROR")

    const updated = await api.put("/api/v1/notifications/preferences", {
      quietHoursEnabled: true,
      quietHoursStart: "22:00",
      quietHoursEnd: "07:00",
      timezone: "UTC",
    })
    expect(updated.status).toBe(200)
    const data = updated.expectSuccess().data as { quietHoursEnabled: boolean; timezone: string }
    expect(data.quietHoursEnabled).toBe(true)
    expect(data.timezone).toBe("UTC")

    const after = await api.get("/api/v1/notifications/preferences")
    expect((after.expectSuccess().data as { quietHoursEnabled: boolean }).quietHoursEnabled).toBe(
      true,
    )
  })
})

describe("api/notifications live updates", () => {
  /** Every connection says who it is in a header, the way a cookie would. */
  function serve(liveConnectionMs?: number) {
    const people = new Map<string, Session>(
      ["ada", "bob"].map((userId) => [
        userId,
        makeSession({ workspaceId: "ws_live", userId, role: "member" }),
      ]),
    )
    const app = new Hono<AppEnv>()
    app.use("*", async (c, next) => {
      c.set("session", people.get(c.req.header("x-person") ?? "") ?? null)
      await next()
    })
    app.route(
      "/api/v1/notifications",
      createRoutes({
        service: {
          // What `/:id` would do with "ws", if it were asked first.
          get: async () => Promise.reject(new Error("the live channel is not reachable")),
        } as unknown as NotificationsService,
        ...(liveConnectionMs === undefined ? {} : { liveConnectionMs }),
      }),
    )
    return Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.fetch, websocket })
  }

  function connect(port: number | undefined, person: string) {
    const received: unknown[] = []
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/v1/notifications/ws`, {
      headers: { "x-person": person },
    } as never)
    ws.onmessage = (event) => received.push(JSON.parse(String(event.data)))
    const closed = new Promise<number>((resolve) => {
      ws.onclose = (event) => resolve(event.code)
    })
    const opened = new Promise<boolean>((resolve) => {
      ws.onopen = () => resolve(true)
      ws.onerror = () => resolve(false)
    })
    return { ws, received, closed, opened }
  }

  test("a notification reaches its owner and nobody else in the workspace", async () => {
    resetRealtimeHub()
    const server = serve()
    try {
      const ada = connect(server.port, "ada")
      const bob = connect(server.port, "bob")
      expect(await Promise.all([ada.opened, bob.opened])).toEqual([true, true])
      const message = { type: "notification.created", after: { title: "Salary review" } }
      publishToChannel(userChannel("ws_live", "ada"), message)
      await Bun.sleep(50)
      expect(ada.received).toEqual([message])
      expect(bob.received).toEqual([])

      ada.ws.close()
      await ada.closed
      await Bun.sleep(20)
      expect(channelSize(userChannel("ws_live", "ada"))).toBe(0)
      expect(channelSize(userChannel("ws_live", "bob"))).toBe(1)
    } finally {
      await server.stop(true)
    }
  })

  test("somebody who loses access is disconnected on every device, and nobody else is", async () => {
    resetRealtimeHub()
    const server = serve()
    try {
      const laptop = connect(server.port, "ada")
      const phone = connect(server.port, "ada")
      const bob = connect(server.port, "bob")
      expect(await Promise.all([laptop.opened, phone.opened, bob.opened])).not.toContain(false)
      disconnectUser("ws_live", "ada")
      expect(await Promise.all([laptop.closed, phone.closed])).toEqual([
        LIVE_CONNECTION_EXPIRED,
        LIVE_CONNECTION_EXPIRED,
      ])
      await Bun.sleep(20)
      expect(channelSize(userChannel("ws_live", "ada"))).toBe(0)
      expect(channelSize(userChannel("ws_live", "bob"))).toBe(1)
    } finally {
      await server.stop(true)
    }
  })

  test("nobody connects without a session, and a connection does not last for ever", async () => {
    resetRealtimeHub()
    const server = serve(60)
    try {
      expect(await connect(server.port, "somebody else").opened).toBe(false)
      const ada = connect(server.port, "ada")
      expect(await ada.opened).toBe(true)
      expect(await ada.closed).toBe(LIVE_CONNECTION_EXPIRED)
      expect(channelSize(userChannel("ws_live", "ada"))).toBe(0)
    } finally {
      await server.stop(true)
    }
  })
})
