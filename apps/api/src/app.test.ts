import { afterEach, describe, expect, test } from "bun:test"
import { createMemoryAuthStore, hashPassword, loginUser, type AuthStore } from "@unsealed-crm/auth"
import { ReferenceNotFoundError } from "@unsealed-crm/database"
import { initObservability } from "@unsealed-crm/observability"
import { websocket, upgradeWebSocket } from "hono/bun"
import { createApp, EXTERNAL_MAIL_PATHS, LASTING_ACCESS_PATHS, type AppDeps } from "./app"
import { createOriginCheck } from "./lib/origins"
import { bodyLimitFor } from "./middleware/body-limit"

type ErrorBody = { error: { code: string; message: string; requestId?: string } }
const errorOf = async (res: Response) => ((await res.json()) as ErrorBody).error

const WEB = "http://localhost:3000"
const KEY = `ucrm_sk_${"k".repeat(43)}`

async function signedIn(role = "owner") {
  const store = createMemoryAuthStore({
    users: [{ id: "user_1", email: "ada@unsealed.local", name: "Ada" }],
    memberships: [{ userId: "user_1", workspaceId: "ws_1", role }],
    passwordHashes: { user_1: await hashPassword("Password123!") },
  })
  const login = await loginUser(store, {
    email: "ada@unsealed.local",
    password: "Password123!",
  })
  if (login.status !== "signed_in") throw new Error("a code was asked for")
  const { token } = login
  return { store, token, cookie: `unsealed_crm_session=${token}` }
}

const keyFor = (role: string, scope = "api"): AppDeps["resolveApiKey"] => {
  return async (raw) =>
    raw === KEY
      ? {
          id: "key_1",
          workspaceId: "ws_1",
          name: "CI",
          role,
          keyPrefix: "ucrm_sk",
          lastFour: "abcd",
          scope,
          createdBy: "user_1",
          creatorConfirmed: true,
          expiresAt: null,
        }
      : null
}

const echo = (app: ReturnType<typeof createApp>, headers: Record<string, string> = {}) =>
  app.request("/api/v1/echo", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ message: "hello" }),
  })

describe("api", () => {
  test("GET /api/v1/ping proves versioning", async () => {
    const res = await createApp().request("/api/v1/ping")
    expect(res.status).toBe(200)
    expect(((await res.json()) as { data: { pong: boolean } }).data.pong).toBe(true)
  })

  test("POST /api/v1/echo validates the boundary", async () => {
    const app = createApp()
    expect((await echo(app)).status).toBe(200)

    const bad = await app.request("/api/v1/echo", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "" }),
    })
    expect(bad.status).toBe(400)
    expect((await errorOf(bad)).code).toBe("VALIDATION_ERROR")
  })

  test("a body that is not JSON is the caller's mistake, not a server error", async () => {
    const res = await createApp().request("/api/v1/echo", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{oops",
    })
    expect(res.status).toBe(400)
    expect((await errorOf(res)).code).toBe("BAD_REQUEST")
  })

  test("GET /api/v1/me requires a session (auth integration point)", async () => {
    const app = createApp()
    expect((await app.request("/api/v1/me")).status).toBe(401)
    // Off unless ALLOW_DEV_SESSION is set. It used to sign anyone in as an owner.
    const headers = { "x-dev-session": "1" }
    expect((await app.request("/api/v1/me", { headers })).status).toBe(401)
  })

  test("unknown routes use the error envelope", async () => {
    const res = await createApp().request("/nope")
    expect(res.status).toBe(404)
    expect((await errorOf(res)).code).toBe("NOT_FOUND")
  })
})

describe("api: request ids", () => {
  test("a caller's own id is kept when it fits the audit log", async () => {
    const res = await createApp().request("/health", { headers: { "x-request-id": "job-42.a:b" } })
    expect(res.headers.get("x-request-id")).toBe("job-42.a:b")
  })

  test.each([["a".repeat(65)], ["two words"], ["<script>"], [""]])("%p is replaced", async (id) => {
    const res = await createApp().request("/health", { headers: { "x-request-id": id } })
    expect(res.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/)
  })
})

describe("api: response headers", () => {
  test("every answer carries them, errors included", async () => {
    const app = createApp()
    for (const path of ["/health", "/api/v1/ping", "/api/v1/me", "/nope", "/openapi.json"]) {
      const { headers } = await app.request(path)
      expect(headers.get("x-content-type-options")).toBe("nosniff")
      expect(headers.get("x-frame-options")).toBe("DENY")
      expect(headers.get("referrer-policy")).toBe("no-referrer")
      expect(headers.get("content-security-policy")).toContain("default-src 'none'")
      expect(headers.get("cache-control")).toBe("no-store")
      // APP_URL is http here, where HSTS would be wrong.
      expect(headers.get("strict-transport-security")).toBeNull()
    }
  })

  test("redirects to presigned files and a route's own headers survive", async () => {
    const app = createApp()
    app.get("/file", (c) => c.redirect("https://files.example.com/a?X-Amz-Signature=abc"))
    app.get("/cached", (c) => c.body("x", 200, { "cache-control": "max-age=60" }))
    app.get("/raw", () => new Response("x"))
    const res = await app.request("/file")
    expect(res.status).toBe(302)
    expect(res.headers.get("location")).toBe("https://files.example.com/a?X-Amz-Signature=abc")
    expect((await app.request("/cached")).headers.get("cache-control")).toBe("max-age=60")
    const raw = await app.request("/raw")
    expect(raw.headers.get("x-content-type-options")).toBe("nosniff")
    expect(raw.headers.get("cache-control")).toBe("no-store")
  })
})

describe("api: which websites may call it", () => {
  const env = { APP_URL: "https://app.example.com/", CORS_ORIGINS: ["https://admin.example.com"] }

  test("production: the web app and CORS_ORIGINS, nothing else", () => {
    const isAllowed = createOriginCheck({ ...env, NODE_ENV: "production" })
    expect(isAllowed("https://app.example.com")).toBe(true)
    expect(isAllowed("https://admin.example.com")).toBe(true)
    for (const origin of [
      "http://app.example.com",
      "https://app.example.com.evil.example",
      "https://evil.example",
      "http://localhost:3000",
      "null",
      "",
    ]) {
      expect(isAllowed(origin)).toBe(false)
    }
  })

  test("development: also any port on this machine", () => {
    const isAllowed = createOriginCheck({ ...env, NODE_ENV: "development" })
    expect(isAllowed("http://127.0.0.1:3104")).toBe(true)
    expect(isAllowed("http://localhost.evil.example")).toBe(false)
  })

  test("CORS answers a preflight for an allowed origin only", async () => {
    const preflight = (origin: string) =>
      createApp().request("/api/v1/echo", {
        method: "OPTIONS",
        headers: { origin, "access-control-request-method": "POST" },
      })
    const allowed = await preflight(WEB)
    expect(allowed.headers.get("access-control-allow-origin")).toBe(WEB)
    expect(allowed.headers.get("access-control-allow-credentials")).toBe("true")
    const refused = await preflight("https://evil.example")
    expect(refused.headers.get("access-control-allow-origin")).toBeNull()
  })

  test("a request with a session cookie must come from an allowed site", async () => {
    const { store, cookie } = await signedIn()
    const app = createApp({ authStore: store })
    const status = async (headers: Record<string, string>) => (await echo(app, headers)).status

    expect(await status({ cookie, origin: WEB })).toBe(200)
    // Scripts and servers send no Origin.
    expect(await status({ cookie })).toBe(200)
    expect(await status({ cookie, origin: "https://evil.example" })).toBe(403)
    expect(await status({ cookie, origin: "null" })).toBe(403)
    expect(await status({ cookie, "sec-fetch-site": "cross-site" })).toBe(403)
    const portal = "unsealed_crm_portal_session=abc"
    expect(await status({ cookie: portal, origin: "https://evil.example" })).toBe(403)
    const emptySession = `unsealed_crm_session=; ${portal}`
    expect(await status({ cookie: emptySession, origin: "https://evil.example" })).toBe(403)
    // No cookie, nothing to abuse.
    expect(await status({ origin: "https://evil.example" })).toBe(200)

    const res = await echo(app, { cookie, origin: "https://evil.example" })
    expect((await errorOf(res)).code).toBe("CROSS_SITE_REQUEST")
    // Reading is what CORS is for: the other site cannot see the answer.
    const read = await app.request("/api/v1/me", {
      headers: { cookie, origin: "https://evil.example" },
    })
    expect(read.status).toBe(200)
    expect(read.headers.get("access-control-allow-origin")).toBeNull()
  })

  test("WebSockets work, and only from an allowed site", async () => {
    const { store, cookie } = await signedIn()
    const app = createApp({ authStore: store })
    app.get(
      "/api/live",
      upgradeWebSocket(() => ({ onOpen: (_event, ws) => ws.send("hello") })),
    )
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.fetch, websocket })
    const open = (origin: string) =>
      new Promise<string>((resolve) => {
        const ws = new WebSocket(`ws://127.0.0.1:${server.port}/api/live`, {
          headers: { cookie, origin },
        } as never)
        ws.onmessage = (event) => {
          resolve(String(event.data))
          ws.close()
        }
        ws.onclose = () => resolve("refused")
      })
    try {
      expect(await open(WEB)).toBe("hello")
      expect(await open("https://evil.example")).toBe("refused")
    } finally {
      await server.stop(true)
    }
  })
})

describe("api: body size", () => {
  const post = (app: ReturnType<typeof createApp>, path: string, body: string | ReadableStream) =>
    app.request(path, {
      method: "POST",
      // A request made in a test carries no length of its own.
      headers: {
        "content-type": "application/json",
        ...(typeof body === "string" ? { "content-length": String(body.length) } : {}),
      },
      body,
    })

  test("more than 1 MB is refused, with or without a stated length", async () => {
    const app = createApp()
    const tooBig = JSON.stringify({ message: "a".repeat(1024 * 1024) })
    for (const body of [tooBig, new Blob([tooBig]).stream()]) {
      const res = await post(app, "/api/v1/echo", body)
      expect(res.status).toBe(413)
      const { code, message } = await errorOf(res)
      expect(code).toBe("PAYLOAD_TOO_LARGE")
      expect(message).toContain("1 MB")
    }
  })

  test("routes that take long texts accept more", async () => {
    const big = JSON.stringify({ csvText: "a".repeat(5_000_000) })
    // Past the size check and stopped by the missing session.
    const res = await post(createApp(), "/api/v1/import-export/imports/1/dry-run", big)
    expect(res.status).toBe(401)
    expect(bodyLimitFor("/api/v1/email/messages")).toBeGreaterThan(3_000_000)
    expect(bodyLimitFor("/api/v1/email/messages/1")).toBe(1024 * 1024)
  })
})

describe("api: when the database does not answer", () => {
  const broken = new Proxy({} as AuthStore, {
    get: () => () => Promise.reject(new Error("connect ECONNREFUSED")),
  })

  test("a session that cannot be checked is 503, not 401", async () => {
    const app = createApp({ authStore: broken })
    const token = "t".repeat(43)
    const signedInHeaders: Record<string, string>[] = [
      { cookie: `unsealed_crm_session=${token}` },
      { authorization: `Bearer ${token}` },
    ]
    for (const headers of signedInHeaders) {
      const res = await app.request("/api/v1/me", { headers })
      expect(res.status).toBe(503)
      expect((await errorOf(res)).code).toBe("SERVICE_UNAVAILABLE")
    }
    // Nobody claimed to be signed in, so nothing had to be checked.
    expect((await app.request("/api/v1/me")).status).toBe(401)
  })

  test("so is an API key", async () => {
    const app = createApp({ resolveApiKey: () => Promise.reject(new Error("down")) })
    const res = await app.request("/api/v1/me", { headers: { authorization: `Bearer ${KEY}` } })
    expect(res.status).toBe(503)
  })

  test("a route that loses the connection half way answers 503 as well", async () => {
    const app = createApp()
    const reason = Object.assign(new Error("gone"), { code: "CONNECTION_CLOSED" })
    app.get("/broken", () => {
      throw new Error("Failed query: select 1", { cause: reason })
    })
    app.get("/bug", () => {
      throw new Error("oops")
    })
    expect((await app.request("/broken")).status).toBe(503)
    expect((await app.request("/bug")).status).toBe(500)
  })

  test("a query that ran into the time limit is 'try again', not a bug", async () => {
    const app = createApp()
    const reason = Object.assign(new Error("canceling statement due to statement timeout"), {
      code: "57014",
    })
    app.get("/slow", () => {
      throw new Error("Failed query: select 1", { cause: reason })
    })
    const res = await app.request("/slow")
    expect(res.status).toBe(503)
    expect((await errorOf(res)).code).toBe("SERVICE_UNAVAILABLE")
  })
})

describe("api: values the database cannot take", () => {
  afterEach(() => initObservability({ service: "api-test" }))

  /** What a route that passes `value` on to Postgres answers and logs. */
  async function answerTo(code: string) {
    const lines: string[] = []
    initObservability({ service: "api-test", write: (line) => void lines.push(line) })
    const app = createApp()
    app.get("/things/:id", () => {
      const reason = Object.assign(new Error("refused"), { code })
      throw new Error('Failed query: select 1 where "id" = $1', { cause: reason })
    })
    const res = await app.request("/things/garbage")
    const levels = lines
      .map((line) => JSON.parse(line) as { level: string; msg: string; code?: string })
      .filter(({ msg }) => msg !== "http_request")
    return { status: res.status, code: (await errorOf(res)).code, levels }
  }

  test.each([
    ["an id that is not a uuid", "22P02"],
    ["a NUL character", "22021"],
    ["a NUL character inside JSON", "22P05"],
    ["a number out of range", "22003"],
    ["a date that does not exist", "22008"],
    ["a text longer than its column", "22001"],
  ])("%s is the caller's mistake, not an error report", async (_name, sqlState) => {
    const { status, code, levels } = await answerTo(sqlState)
    expect({ status, code }).toEqual({ status: 400, code: "BAD_REQUEST" })
    expect(levels).toMatchObject([{ level: "warn", msg: "value_refused", code: sqlState }])
  })

  test("so is a reference to a record of another workspace", async () => {
    const lines: string[] = []
    initObservability({ service: "api-test", write: (line) => void lines.push(line) })
    const app = createApp()
    app.post("/messages", () => {
      throw new ReferenceNotFoundError("conversation")
    })
    const res = await app.request("/messages", { method: "POST" })
    expect(res.status).toBe(404)
    expect(await errorOf(res)).toMatchObject({
      code: "NOT_FOUND",
      message: "conversation not found",
    })
    expect(lines.filter((line) => line.includes("unhandled_error"))).toEqual([])
  })

  test("a query that is wrong by itself still is one", async () => {
    // undefined_column: nothing a caller sends can cause that.
    const { status, levels } = await answerTo("42703")
    expect(status).toBe(500)
    expect(levels).toMatchObject([{ level: "error", msg: "unhandled_error" }])
  })
})

describe("api: API keys", () => {
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` })
  const withKey = (role: string, path: string, init: RequestInit = {}) =>
    createApp({ authStore: createMemoryAuthStore(), resolveApiKey: keyFor(role) }).request(path, {
      ...init,
      headers: { "content-type": "application/json", ...bearer(KEY) },
    })

  test("a key signs in, an unknown one does not", async () => {
    const res = await withKey("viewer", "/api/v1/me")
    expect(res.status).toBe(200)
    const { data } = (await res.json()) as { data: { user: { name: string } } }
    expect(data.user.name).toBe("API key: CI")
    const unknown = `ucrm_sk_${"x".repeat(43)}`
    const app = createApp({ resolveApiKey: keyFor("viewer") })
    expect((await app.request("/api/v1/me", { headers: bearer(unknown) })).status).toBe(401)
  })

  test("a key costs no session lookup", async () => {
    let lookups = 0
    const store = createMemoryAuthStore()
    const counting: AuthStore = {
      ...store,
      findSessionByTokenHash: (hash) => {
        lookups += 1
        return store.findSessionByTokenHash(hash)
      },
    }
    const app = createApp({ authStore: counting, resolveApiKey: keyFor("viewer") })
    expect((await app.request("/api/v1/me", { headers: bearer(KEY) })).status).toBe(200)
    expect(lookups).toBe(0)
    await app.request("/api/v1/me", { headers: bearer("s".repeat(43)) })
    expect(lookups).toBe(1)
  })

  test.each([
    ["GET", "/api/v1/api-webhooks/keys"],
    ["POST", "/api/v1/api-webhooks/keys"],
    ["DELETE", "/api/v1/api-webhooks/keys/1"],
    ["PATCH", "/api/v1/settings/workspace"],
    ["GET", "/api/v1/settings/members"],
    ["PATCH", "/api/v1/settings/members/1/role"],
    ["POST", "/api/v1/settings/members/1/deactivate"],
    ["POST", "/api/v1/settings/members/1/reactivate"],
    ["GET", "/api/v1/settings/invites"],
    ["POST", "/api/v1/settings/invites"],
    ["POST", "/api/v1/settings/invites/1/resend"],
    ["DELETE", "/api/v1/settings/invites/1"],
    ["GET", "/api/v1/auth/me"],
    ["POST", "/api/v1/auth/logout"],
    ["GET", "/api/v1/notifications"],
    ["PUT", "/api/v1/notifications/preferences"],
    ["GET", "/api/v1/ai/conversations"],
    ["GET", "/api/v1/ai/conversations/1"],
    ["POST", "/api/v1/ai/chat"],
    ["POST", "/api/v1/ai/governance/requests/1/apply"],
  ])("even an owner's key cannot %s %s", async (method, path) => {
    const res = await withKey("owner", path, {
      method,
      ...(method === "GET" ? {} : { body: "{}" }),
    })
    expect(res.status).toBe(403)
    expect((await errorOf(res)).code).toBe("API_KEY_NOT_ALLOWED")
  })

  test.each([
    ["GET", "/api/v1/people"],
    ["POST", "/api/v1/people"],
    ["DELETE", "/api/v1/people/1"],
    ["POST", "/api/v1/echo"],
  ])("a key made for an AI assistant cannot %s %s, whatever its role", async (method, path) => {
    const res = await createApp({ resolveApiKey: keyFor("owner", "mcp") }).request(path, {
      method,
      headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json" },
      ...(method === "GET" ? {} : { body: "{}" }),
    })
    expect(res.status).toBe(403)
    const error = await errorOf(res)
    expect(error.code).toBe("API_KEY_NOT_ALLOWED")
    expect(error.message).toContain("only works for AI assistants")
  })

  test("a key is never a system admin, whoever made it", async () => {
    const res = await withKey("owner", "/api/v1/system/ai-connections")
    expect(res.status).toBe(403)
  })

  test("the same routes stay open to a person", async () => {
    const { store, cookie, token } = await signedIn()
    const app = createApp({ authStore: store })
    const signedInHeaders: Record<string, string>[] = [{ cookie }, bearer(token)]
    for (const headers of signedInHeaders) {
      expect((await app.request("/api/v1/auth/me", { headers })).status).toBe(200)
    }
  })
})

describe("api/app what has to wait until an address is confirmed", () => {
  const guarded = [...EXTERNAL_MAIL_PATHS, ...LASTING_ACCESS_PATHS]

  test("every guarded address is a real route", () => {
    const routes = new Set(createApp().routes.map((route) => `${route.method} ${route.path}`))
    for (const path of guarded) {
      const writes = ["POST", "PATCH", "PUT"].filter((method) => routes.has(`${method} ${path}`))
      expect({ path, writes: writes.length > 0 }).toEqual({ path, writes: true })
    }
  })

  test.each(guarded)("%s is refused, but only while mail could be sent", async (path) => {
    const { store, cookie } = await signedIn()
    for (const user of store.data.users.values()) user.emailVerifiedAt = null
    const send = async (mailDelivers: boolean) => {
      const app = createApp({ authStore: store, mailDelivers: () => mailDelivers })
      const res = await app.request(path.replace(/:\w+/g, "not-an-id"), {
        method: "POST",
        headers: { cookie, origin: WEB, "content-type": "application/json" },
        body: "not json",
      })
      return `${res.status} ${(await errorOf(res)).code}`
    }
    expect(await send(true)).toBe("403 EMAIL_NOT_VERIFIED")
    // Past the guard it is refused for what it says, before anything needs a database.
    expect(await send(false)).not.toContain("EMAIL_NOT_VERIFIED")
  })
})

describe("api/app working in a workspace", () => {
  const get = (app: ReturnType<typeof createApp>, cookie: string, headers = {}) =>
    app.request("/api/v1/me", { headers: { cookie, ...headers } })

  test("a page loaded for another workspace is told to reload, a key is not asked", async () => {
    const { store, cookie } = await signedIn()
    const app = createApp({ authStore: store, resolveApiKey: keyFor("admin") })
    expect((await get(app, cookie, { "x-workspace-id": "ws_1" })).status).toBe(200)
    const stale = await get(app, cookie, { "x-workspace-id": "ws_2" })
    expect(stale.status).toBe(409)
    expect((await errorOf(stale)).code).toBe("WORKSPACE_CHANGED")
    const key = await app.request("/api/v1/me", {
      headers: { authorization: `Bearer ${KEY}`, "x-workspace-id": "ws_2" },
    })
    expect(key.status).toBe(200)
  })

  test("somebody who was removed is not signed out, but gets nothing of the workspace", async () => {
    const { store, cookie } = await signedIn()
    const app = createApp({ authStore: store })
    store.data.memberships.splice(0)
    const refused = await get(app, cookie)
    expect(refused.status).toBe(403)
    expect((await errorOf(refused)).code).toBe("NO_WORKSPACE")
    const me = await app.request("/api/v1/auth/me", { headers: { cookie } })
    expect(me.status).toBe(200)
    expect(((await me.json()) as { data: { workspaceId: string | null } }).data.workspaceId).toBe(
      null,
    )
  })
})
