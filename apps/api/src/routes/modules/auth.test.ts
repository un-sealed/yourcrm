import { describe, expect, test } from "bun:test"
import {
  createMemoryAuthStore,
  devSession,
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  MemoryRateLimiter,
  totpCode,
  totpStepAt,
  type AccountMailMessage,
  type AuthStore,
} from "@unsealed-crm/auth"
import { Hono } from "hono"
import type { AppEnv } from "../../hono-env"
import { auth, requireConfirmedEmail } from "../../middleware/auth"
import { createRoutes, type AuthRouteDeps } from "./auth"

/**
 * Hermetic API tests: the route factory takes an `AuthStore`, so tests run
 * against `createMemoryAuthStore()` — no live Postgres. The global `auth()`
 * middleware is mounted too (not just this module's routes) so `/me`
 * exercises the real cookie -> session resolution path, exactly as the
 * running server does.
 */
function testApp(store: AuthStore, deps: Omit<AuthRouteDeps, "store"> = {}) {
  const app = new Hono<AppEnv>()
  app.use("*", async (c, next) => {
    c.set("requestId", "test-request")
    await next()
  })
  app.use("*", auth(store))
  app.route(
    "/api/v1/auth",
    createRoutes({ store, onJoined: async () => {}, endConnections: async () => {}, ...deps }),
  )
  return app
}

/** An app whose mail lands in a list, with everything in the background finished. */
function appWithMail(store: AuthStore, deps: Omit<AuthRouteDeps, "store"> = {}) {
  const sent: AccountMailMessage[] = []
  const background: Promise<void>[] = []
  const app = testApp(store, {
    mail: { delivers: true, send: async (message) => void sent.push(message) },
    inBackground: (_task, work) => void background.push(work()),
    ...deps,
  })
  return {
    app,
    async tokenFor(kind: AccountMailMessage["kind"]): Promise<string> {
      await Promise.all(background.splice(0))
      const mail = sent.splice(0).find((m) => m.kind === kind)
      if (!mail || !("token" in mail)) throw new Error(`no ${kind} mail was sent`)
      return mail.token
    },
    async kinds(): Promise<string[]> {
      await Promise.all(background.splice(0))
      return sent.splice(0).map((m) => m.kind)
    },
  }
}

async function dataOf<T>(res: Response): Promise<T> {
  return ((await res.json()) as { data: T }).data
}

async function codeOf(res: Response): Promise<string> {
  return ((await res.json()) as { error: { code: string } }).error.code
}

const LOGIN = { email: "owner@unsealed.local", password: "Password123!" }

async function cookieFor(app: Hono<AppEnv>): Promise<string> {
  const res = await postJson(app, "/api/v1/auth/login", LOGIN)
  return `unsealed_crm_session=${encodeURIComponent(sessionTokenFromCookie(res))}`
}

async function seededStore(): Promise<ReturnType<typeof createMemoryAuthStore>> {
  const passwordHash = await hashPassword("Password123!")
  return createMemoryAuthStore({
    users: [{ id: "user_1", email: "owner@unsealed.local", name: "Owner" }],
    memberships: [{ userId: "user_1", workspaceId: "ws_1", role: "owner" }],
    passwordHashes: { user_1: passwordHash },
  })
}

function postJson(
  app: Hono<AppEnv>,
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
) {
  return app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  })
}

function sessionTokenFromCookie(res: Response): string {
  const raw = res.headers.get("set-cookie") ?? ""
  const match = raw.match(/unsealed_crm_session=([^;]+)/)
  if (!match?.[1]) throw new Error(`no session cookie in Set-Cookie header: ${raw}`)
  return decodeURIComponent(match[1])
}

describe("api/auth", () => {
  test("signup creates a user + workspace, sets a spec-compliant cookie, 201", async () => {
    const app = testApp(createMemoryAuthStore())
    const res = await postJson(app, "/api/v1/auth/signup", {
      name: "Ada Lovelace",
      email: "ada@example.com",
      password: "Password123!",
    })
    expect(res.status).toBe(201)

    const cookie = res.headers.get("set-cookie") ?? ""
    expect(cookie).toContain("unsealed_crm_session=")
    expect(cookie).toContain("HttpOnly")
    expect(cookie).toContain("SameSite=Lax")
    expect(cookie).toContain("Path=/")
    // Dev/test runs over plain http — must not be marked Secure or the demo breaks.
    expect(cookie).not.toContain("Secure")

    const body = (await res.json()) as {
      data: { user: { email: string }; workspaceId: string | null }
    }
    expect(body.data.user.email).toBe("ada@example.com")
    expect(body.data.workspaceId).toBeTruthy()
  })

  test("signup with a taken email is 409 EMAIL_TAKEN", async () => {
    const app = testApp(await seededStore())
    const res = await postJson(app, "/api/v1/auth/signup", {
      name: "Duplicate",
      email: "owner@unsealed.local",
      password: "Password123!",
    })
    expect(res.status).toBe(409)
    const body = (await res.json()) as { error: { code: string } }
    expect(body.error.code).toBe("EMAIL_TAKEN")
  })

  test("signup validates the request body", async () => {
    const app = testApp(createMemoryAuthStore())
    const res = await postJson(app, "/api/v1/auth/signup", {
      name: "",
      email: "not-an-email",
      password: "short",
    })
    expect(res.status).toBe(400)
    const body = (await res.json()) as { error: { code: string } }
    expect(body.error.code).toBe("VALIDATION_ERROR")
  })

  test("login with correct credentials sets the cookie and returns the session", async () => {
    const app = testApp(await seededStore())
    const res = await postJson(app, "/api/v1/auth/login", {
      email: "owner@unsealed.local",
      password: "Password123!",
    })
    expect(res.status).toBe(200)
    expect(res.headers.get("set-cookie")).toContain("unsealed_crm_session=")
    const body = (await res.json()) as { data: { user: { email: string }; workspaceId: string } }
    expect(body.data.user.email).toBe("owner@unsealed.local")
    expect(body.data.workspaceId).toBe("ws_1")
  })

  test("login failures are generic whether the email is unknown or the password is wrong", async () => {
    const app = testApp(await seededStore())
    const unknownEmail = await postJson(app, "/api/v1/auth/login", {
      email: "nope@unsealed.local",
      password: "Password123!",
    })
    const wrongPassword = await postJson(app, "/api/v1/auth/login", {
      email: "owner@unsealed.local",
      password: "WrongPass123!",
    })
    expect(unknownEmail.status).toBe(401)
    expect(wrongPassword.status).toBe(401)
    const unknownBody = (await unknownEmail.json()) as { error: { code: string; message: string } }
    const wrongBody = (await wrongPassword.json()) as { error: { code: string; message: string } }
    expect(unknownBody.error.code).toBe("INVALID_CREDENTIALS")
    expect(unknownBody.error.message).toBe("Invalid email or password")
    expect(wrongBody.error.message).toBe("Invalid email or password")
    // No cookie is set on failure.
    expect(unknownEmail.headers.get("set-cookie")).toBeNull()
  })

  test("login is rate limited per account", async () => {
    const store = await seededStore()
    const limiters = {
      perIp: new MemoryRateLimiter({ maxAttempts: 30, windowMs: 60_000 }),
      perAccount: new MemoryRateLimiter({ maxAttempts: 2, windowMs: 60_000 }),
    }
    const app = testApp(store, { limiters })
    const attempt = () =>
      postJson(app, "/api/v1/auth/login", {
        email: "owner@unsealed.local",
        password: "WrongPass123!",
      })
    await attempt()
    await attempt()
    const third = await attempt()
    expect(third.status).toBe(429)
    expect(Number(third.headers.get("retry-after"))).toBeWithin(1, 61)
    const body = (await third.json()) as { error: { code: string } }
    expect(body.error.code).toBe("RATE_LIMITED")
  })

  const newAccount = (n: number) => ({
    email: `new${n}@unsealed.local`,
    name: "New Person",
    password: "Password123!",
  })

  test("signup is rate limited per address", async () => {
    const app = testApp(await seededStore(), {
      signupLimiter: new MemoryRateLimiter({ maxAttempts: 1, windowMs: 60_000 }),
    })
    expect((await postJson(app, "/api/v1/auth/signup", newAccount(1))).status).toBe(201)
    const second = await postJson(app, "/api/v1/auth/signup", newAccount(2))
    expect(second.status).toBe(429)
    expect(Number(second.headers.get("retry-after"))).toBeWithin(1, 61)
  })

  test.each([
    ["invite_only", "SIGNUP_INVITE_ONLY"],
    ["closed", "SIGNUP_CLOSED"],
  ] as const)("signup answers 403 when the mode is %s", async (signupMode, code) => {
    const store = await seededStore()
    const app = testApp(store, { signupMode })
    // Also without a valid form: whoever may not sign up need not fill it in.
    for (const body of [newAccount(1), {}]) {
      const res = await postJson(app, "/api/v1/auth/signup", body)
      expect(res.status).toBe(403)
      expect(res.headers.get("set-cookie")).toBeNull()
      const { error } = (await res.json()) as { error: { code: string; message: string } }
      expect(error.code).toBe(code)
      expect(error.message).not.toBe("")
    }
    expect(await store.findUserByEmail("new1@unsealed.local")).toBeNull()
  })

  test("logout revokes the session and clears the cookie; /me then 401", async () => {
    const disconnected: string[][] = []
    const app = testApp(await seededStore(), {
      endConnections: async (...who) => void disconnected.push(who),
    })
    const loginRes = await postJson(app, "/api/v1/auth/login", {
      email: "owner@unsealed.local",
      password: "Password123!",
    })
    const token = sessionTokenFromCookie(loginRes)
    const { user, workspaceId } = await dataOf<{ user: { id: string }; workspaceId: string }>(
      loginRes,
    )

    const meBefore = await app.request("/api/v1/auth/me", {
      headers: { cookie: `unsealed_crm_session=${token}` },
    })
    expect(meBefore.status).toBe(200)

    const logoutRes = await app.request("/api/v1/auth/logout", {
      method: "POST",
      headers: { cookie: `unsealed_crm_session=${token}` },
    })
    expect(logoutRes.status).toBe(200)
    expect(logoutRes.headers.get("set-cookie")).toContain("Max-Age=0")
    expect(disconnected).toEqual([[workspaceId, user.id]])

    const meAfter = await app.request("/api/v1/auth/me", {
      headers: { cookie: `unsealed_crm_session=${token}` },
    })
    expect(meAfter.status).toBe(401)
  })

  test("logout also ends a session that is used as a bearer token", async () => {
    const app = testApp(await seededStore(), { endConnections: async () => {} })
    const login = await postJson(app, "/api/v1/auth/login", {
      email: "owner@unsealed.local",
      password: "Password123!",
    })
    const headers = { authorization: `Bearer ${sessionTokenFromCookie(login)}` }
    expect((await app.request("/api/v1/auth/me", { headers })).status).toBe(200)
    expect((await app.request("/api/v1/auth/logout", { method: "POST", headers })).status).toBe(200)
    expect((await app.request("/api/v1/auth/me", { headers })).status).toBe(401)
  })

  test("logout is idempotent with no session cookie present", async () => {
    const app = testApp(await seededStore())
    const res = await app.request("/api/v1/auth/logout", { method: "POST" })
    expect(res.status).toBe(200)
  })

  test("me without a session is 401", async () => {
    const app = testApp(await seededStore())
    const res = await app.request("/api/v1/auth/me")
    expect(res.status).toBe(401)
    const body = (await res.json()) as { error: { code: string } }
    expect(body.error.code).toBe("UNAUTHORIZED")
  })

  test("me with a valid session returns the current user", async () => {
    const app = testApp(await seededStore())
    const loginRes = await postJson(app, "/api/v1/auth/login", {
      email: "owner@unsealed.local",
      password: "Password123!",
    })
    const token = sessionTokenFromCookie(loginRes)
    const res = await app.request("/api/v1/auth/me", {
      headers: { cookie: `unsealed_crm_session=${token}` },
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { data: { user: { email: string } } }
    expect(body.data.user.email).toBe("owner@unsealed.local")
  })
})

describe("api/auth password reset", () => {
  test("the answer is the same for everybody, and a link works once", async () => {
    const { app, tokenFor, kinds } = appWithMail(await seededStore())
    const unknown = await postJson(app, "/api/v1/auth/password/forgot", { email: "no@one.example" })
    expect(await kinds()).toEqual([])
    const known = await postJson(app, "/api/v1/auth/password/forgot", { email: LOGIN.email })
    expect([unknown.status, known.status]).toEqual([202, 202])
    expect(await unknown.json()).toEqual(await known.json())

    const token = await tokenFor("password_reset")
    // A scanner looks at the link first, several times.
    for (let i = 0; i < 3; i++) {
      const check = await postJson(app, "/api/v1/auth/password/check", { token })
      expect(await dataOf<{ email: string }>(check)).toEqual({ email: LOGIN.email })
    }
    const cookie = await cookieFor(app)
    const password = "a new password"
    expect((await postJson(app, "/api/v1/auth/password/reset", { token, password })).status).toBe(
      200,
    )
    expect((await app.request("/api/v1/auth/me", { headers: { cookie } })).status).toBe(401)
    const again = await postJson(app, "/api/v1/auth/password/reset", { token, password })
    expect([again.status, await codeOf(again)]).toEqual([410, "LINK_USED"])
  })

  test("without mail it is a clear refusal", async () => {
    const app = testApp(await seededStore(), {
      mail: { delivers: false, send: async () => undefined },
    })
    const res = await postJson(app, "/api/v1/auth/password/forgot", { email: LOGIN.email })
    expect([res.status, await codeOf(res)]).toEqual([503, "MAIL_NOT_CONFIGURED"])
    const options = await app.request("/api/v1/auth/options")
    expect(await dataOf(options)).toEqual({ signupMode: "open", mailDelivers: false })
  })
})

describe("api/auth two-step sign-in", () => {
  test("password, then code; no cookie in between", async () => {
    const { app } = appWithMail(await seededStore())
    const cookie = await cookieFor(app)
    const start = await postJson(
      app,
      "/api/v1/auth/two-step/start",
      { password: LOGIN.password },
      { cookie },
    )
    const { secret } = await dataOf<{ secret: string }>(start)
    const confirm = await postJson(
      app,
      "/api/v1/auth/two-step/confirm",
      { code: totpCode(secret, totpStepAt(Date.now())) },
      { cookie },
    )
    const { recoveryCodes } = await dataOf<{ recoveryCodes: string[] }>(confirm)
    expect(recoveryCodes).toHaveLength(10)

    const login = await postJson(app, "/api/v1/auth/login", LOGIN)
    expect(login.status).toBe(200)
    expect(login.headers.get("set-cookie")).toBeNull()
    const { challenge, codeNeeded } = await dataOf<{ challenge: string; codeNeeded: boolean }>(
      login,
    )
    expect(codeNeeded).toBe(true)
    const asCookie = await app.request("/api/v1/auth/me", {
      headers: { cookie: `unsealed_crm_session=${challenge}` },
    })
    expect(asCookie.status).toBe(401)

    const wrong = await postJson(app, "/api/v1/auth/login/code", { challenge, code: "000000" })
    expect([wrong.status, await codeOf(wrong)]).toEqual([401, "WRONG_CODE"])
    const code = recoveryCodes[0]
    const right = await postJson(app, "/api/v1/auth/login/code", { challenge, code })
    expect(right.status).toBe(200)
    expect(sessionTokenFromCookie(right)).toHaveLength(43)
  })
})

describe("api/auth confirming an address", () => {
  test("a new account is reminded until the link was used", async () => {
    const { app, tokenFor } = appWithMail(await seededStore())
    const signup = await postJson(app, "/api/v1/auth/signup", {
      name: "New",
      email: "new@unsealed.local",
      password: "Password123!",
    })
    type Me = { needsEmailConfirmation: boolean; user: { emailVerified: boolean } }
    expect((await dataOf<Me>(signup.clone())).needsEmailConfirmation).toBe(true)
    const cookie = `unsealed_crm_session=${sessionTokenFromCookie(signup)}`
    const token = await tokenFor("confirm_email")
    expect((await postJson(app, "/api/v1/auth/email/confirm", { token })).status).toBe(200)
    const me = await app.request("/api/v1/auth/me", { headers: { cookie } })
    expect(await dataOf<Me>(me)).toMatchObject({
      needsEmailConfirmation: false,
      user: { emailVerified: true },
    })
  })

  test("until then, what goes to strangers is refused; without mail it is not", async () => {
    const store = await seededStore()
    for (const user of store.data.users.values()) user.emailVerifiedAt = null
    for (const [delivers, status] of [
      [true, 403],
      [false, 204],
    ] as const) {
      const app = new Hono<AppEnv>()
      app.use("*", auth(store))
      app.use(
        "/send",
        requireConfirmedEmail(() => delivers),
      )
      app.all("/send", (c) => c.body(null, 204))
      app.route("/api/v1/auth", createRoutes({ store }))
      const cookie = await cookieFor(app)
      const send = (method: string) => app.request("/send", { method, headers: { cookie } })
      expect((await send("POST")).status).toBe(status)
      expect((await send("GET")).status).toBe(204)
    }
  })
})

describe("api/auth workspaces and invitations", () => {
  async function invited() {
    const store = await seededStore()
    const token = generateSessionToken()
    store.data.workspaces.set("ws_1", { name: "Acme", slug: "acme" })
    store.data.invitations.push({
      id: "invite_1",
      workspaceId: "ws_1",
      email: "ada@example.com",
      role: "member",
      expiresAt: new Date(Date.now() + 60_000),
      acceptedAt: null,
      revokedAt: null,
      inviterName: "Owner",
      invitedBy: "user_1",
      tokenHash: hashSessionToken(token),
      emailed: true,
    })
    return { store, token }
  }

  test("an invited person joins although sign-up is closed", async () => {
    const { store, token } = await invited()
    const { app } = appWithMail(store, { signupMode: "closed" })
    const check = await postJson(app, "/api/v1/auth/invitations/check", { token })
    expect(await dataOf(check)).toMatchObject({ workspaceName: "Acme", next: "create_account" })
    const accept = await postJson(app, "/api/v1/auth/invitations/accept", {
      token,
      name: "Ada",
      password: "Password123!",
    })
    expect(accept.status).toBe(201)
    const cookie = `unsealed_crm_session=${sessionTokenFromCookie(accept)}`
    const me = await app.request("/api/v1/auth/me", { headers: { cookie } })
    // Being invited is not permission to open workspaces of their own.
    expect(await dataOf(me)).toMatchObject({
      workspaceId: "ws_1",
      canCreateWorkspace: false,
      needsEmailConfirmation: false,
    })
    const create = await postJson(app, "/api/v1/auth/workspaces", { name: "Mine" }, { cookie })
    expect([create.status, await codeOf(create)]).toEqual([403, "WORKSPACE_CREATION_CLOSED"])
  })

  test("creates a workspace, continues there and switches back", async () => {
    const { app } = appWithMail(await seededStore())
    const cookie = await cookieFor(app)
    const workspaceOf = async () => {
      const me = await app.request("/api/v1/auth/me", { headers: { cookie } })
      return (await dataOf<{ workspaceId: string }>(me)).workspaceId
    }
    const create = await postJson(app, "/api/v1/auth/workspaces", { name: "Second" }, { cookie })
    const { workspaceId } = await dataOf<{ workspaceId: string }>(create)
    expect(await workspaceOf()).toBe(workspaceId)
    const foreign = crypto.randomUUID()
    const refused = await postJson(
      app,
      "/api/v1/auth/workspaces/switch",
      { workspaceId: foreign },
      { cookie },
    )
    expect([refused.status, await codeOf(refused)]).toEqual([404, "NOT_A_MEMBER"])
    expect(await workspaceOf()).toBe(workspaceId)
  })

  test("everything about an account needs the person, not a key", async () => {
    const store = await seededStore()
    const app = new Hono<AppEnv>()
    app.use("*", async (c, next) => {
      const via = c.req.header("x-test-via")
      c.set("session", via ? { ...devSession(), via: via as "api_key" } : null)
      await next()
    })
    app.route("/api/v1/auth", createRoutes({ store }))
    const PUBLIC =
      /\/(options|login|login\/code|signup|logout|password\/(forgot|check|reset)|email\/(check|confirm)|invitations\/(check|accept))$/
    const routes = app.routes.filter((r) => r.method !== "ALL" && !PUBLIC.test(r.path))
    const unique = [...new Set(routes.map((r) => `${r.method} ${r.path}`))]
    expect(unique.length).toBeGreaterThan(14)
    for (const route of unique) {
      const [method = "", path = ""] = route.split(" ")
      const nobody = await app.request(path, { method })
      expect({ route, status: nobody.status }).toEqual({ route, status: 401 })
      const key = await app.request(path, { method, headers: { "x-test-via": "api_key" } })
      expect({ route, status: key.status }).toEqual({ route, status: 403 })
    }
  })
})
