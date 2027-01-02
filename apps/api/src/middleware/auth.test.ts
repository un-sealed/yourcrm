import { describe, expect, test } from "bun:test"
import { Hono } from "hono"
import {
  createMemoryAuthStore,
  hashPassword,
  loginUser,
  logoutUser,
  resolveSession,
  type AuthStore,
} from "@unsealed-crm/auth"
import type { AppEnv } from "../hono-env"
import { auth, requireSession } from "./auth"
import { authorize } from "../lib/authorization"

async function viewerStore(): Promise<{ store: AuthStore; viewerToken: string }> {
  const ownerHash = await hashPassword("OwnerPass123!")
  const viewerHash = await hashPassword("ViewerPass123!")
  const store = createMemoryAuthStore({
    users: [
      { id: "user_owner", email: "owner@unsealed.local", name: "Owner" },
      { id: "user_viewer", email: "viewer@unsealed.local", name: "Viewer" },
    ],
    memberships: [
      { userId: "user_owner", workspaceId: "ws_acme", role: "owner" },
      { userId: "user_viewer", workspaceId: "ws_acme", role: "viewer" },
    ],
    passwordHashes: { user_owner: ownerHash, user_viewer: viewerHash },
  })
  const login = await loginUser(
    store,
    { email: "viewer@unsealed.local", password: "ViewerPass123!" },
    { ip: "10.9.0.1" },
  )
  if (login.status !== "signed_in") throw new Error("a code was asked for")
  return { store, viewerToken: login.token }
}

function testApp(store: AuthStore, allowDevSession?: boolean) {
  const app = new Hono<AppEnv>()
  app.use("*", async (c, next) => {
    c.set("requestId", "test-request")
    await next()
  })
  app.use("*", auth(store, allowDevSession))
  app.get("/me", requireSession(), (c) => {
    const session = c.get("session")
    return c.json({
      data: { user: session?.user, workspaceId: session?.workspaceId, via: session?.via },
    })
  })
  return app
}

describe("api/middleware/auth", () => {
  test("valid session cookie returns the real user on /me", async () => {
    const { store, viewerToken } = await viewerStore()
    const res = await testApp(store).request("/me", {
      headers: { cookie: `unsealed_crm_session=${viewerToken}` },
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { data: { user: { email: string }; via: string } }
    expect(body.data.user.email).toBe("viewer@unsealed.local")
    expect(body.data.via).toBe("cookie")
  })

  test("bearer tokens authenticate API clients", async () => {
    const { store, viewerToken } = await viewerStore()
    const res = await testApp(store).request("/me", {
      headers: { authorization: `Bearer ${viewerToken}` },
    })
    expect(res.status).toBe(200)
    expect(((await res.json()) as { data: { via: string } }).data.via).toBe("bearer")
  })

  test("revoked sessions are rejected with 401", async () => {
    const { store, viewerToken } = await viewerStore()
    await logoutUser(store, viewerToken)
    const res = await testApp(store).request("/me", {
      headers: { cookie: `unsealed_crm_session=${viewerToken}` },
    })
    expect(res.status).toBe(401)
  })

  test("x-dev-session works only when it was switched on", async () => {
    const store = createMemoryAuthStore()
    const status = async (allowed: boolean | undefined, value = "1") =>
      (await testApp(store, allowed).request("/me", { headers: { "x-dev-session": value } })).status
    expect(await status(undefined)).toBe(401)
    expect(await status(false)).toBe(401)
    expect(await status(true)).toBe(200)
    expect(await status(true, "0")).toBe(401)
  })

  test("a real session wins over x-dev-session", async () => {
    const { store, viewerToken } = await viewerStore()
    const res = await testApp(store, true).request("/me", {
      headers: { cookie: `unsealed_crm_session=${viewerToken}`, "x-dev-session": "1" },
    })
    const body = (await res.json()) as { data: { user: { email: string } } }
    expect(body.data.user.email).toBe("viewer@unsealed.local")
  })

  test("a database that does not answer is 503, never 'signed out'", async () => {
    const { store, viewerToken } = await viewerStore()
    const failing: AuthStore = {
      ...store,
      findSessionByTokenHash: () => Promise.reject(new Error("connect ECONNREFUSED")),
    }
    // Not even the development header may paper over it.
    const res = await testApp(failing, true).request("/me", {
      headers: { cookie: `unsealed_crm_session=${viewerToken}`, "x-dev-session": "1" },
    })
    expect(res.status).toBe(503)
    const { error } = (await res.json()) as { error: { code: string; requestId: string } }
    expect(error.code).toBe("SERVICE_UNAVAILABLE")
    expect(error.requestId).toBe("test-request")
  })

  test("missing sessions still return 401 (no DB required)", async () => {
    const res = await testApp(createMemoryAuthStore()).request("/me")
    expect(res.status).toBe(401)
  })

  test("viewer role is denied destructive actions via authorize()", async () => {
    const { store, viewerToken } = await viewerStore()
    const session = await resolveSession(store, viewerToken)
    expect(session?.memberships).toEqual([{ workspaceId: "ws_acme", role: "viewer" }])
    expect(() => authorize(session, { object: "deal", action: "delete" })).toThrow()
    expect(authorize(session, { object: "deal", action: "read" }).actorId).toBe("user_viewer")
  })
})
