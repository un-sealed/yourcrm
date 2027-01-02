import { describe, expect, test } from "bun:test"
import type { ResolvedPublicApiKey } from "@unsealed-crm/crm/src/api-webhooks"
import { writeAudit, type AuditDb } from "@unsealed-crm/database"
import { Hono } from "hono"
import type { AppEnv } from "../hono-env"
import { requireConfirmedEmail } from "../middleware/auth"
import { limitToCreator, publicApiKeyAuth } from "./api-key-auth"

const RAW = `ucrm_sk_${"k".repeat(43)}`

const storedKey = (overrides: Partial<ResolvedPublicApiKey> = {}): ResolvedPublicApiKey => ({
  id: "key_1",
  workspaceId: "ws_1",
  name: "CI",
  role: "admin",
  keyPrefix: "ucrm_sk",
  lastFour: "kkkk",
  scope: "api",
  createdBy: "user_1",
  creatorConfirmed: true,
  expiresAt: null,
  ...overrides,
})

describe("api/lib/api-key-auth: a key never outranks the person who made it", () => {
  /** The role a key ends up with when its maker has `creatorRole` today. */
  async function roleToday(key: ResolvedPublicApiKey, creatorRole: string | null) {
    const asked: string[] = []
    const resolve = limitToCreator(
      async () => key,
      async (workspaceId, userId) => {
        asked.push(`${workspaceId}/${userId}`)
        return creatorRole
      },
    )
    return { role: (await resolve(RAW))?.role ?? null, asked }
  }

  test("it keeps its own role while its maker may do at least as much", async () => {
    expect(await roleToday(storedKey(), "admin")).toEqual({ role: "admin", asked: ["ws_1/user_1"] })
    expect((await roleToday(storedKey({ role: "viewer" }), "owner")).role).toBe("viewer")
  })

  test("it follows its maker down", async () => {
    expect((await roleToday(storedKey(), "member")).role).toBe("member")
    expect((await roleToday(storedKey({ role: "member" }), "viewer")).role).toBe("viewer")
  })

  test("it stops working when its maker has left the workspace", async () => {
    expect((await roleToday(storedKey(), null)).role).toBeNull()
  })

  test("nobody to answer for it: it does not work either", async () => {
    expect(await roleToday(storedKey({ createdBy: null }), "owner")).toEqual({
      role: null,
      asked: [],
    })
  })

  test("an unknown key stays unknown", async () => {
    const resolve = limitToCreator(
      async () => null,
      async () => "owner",
    )
    expect(await resolve(RAW)).toBeNull()
  })
})

describe("api/lib/api-key-auth: the session a key acts as", () => {
  test("the audit log names the key for everything the request changes", async () => {
    const rows: Record<string, unknown>[] = []
    const db = {
      insert: () => ({
        values: (row: Record<string, unknown>) => ({ returning: async () => void rows.push(row) }),
      }),
    } as unknown as AuditDb
    const app = new Hono<AppEnv>()
    app.use("*", publicApiKeyAuth({ resolve: async (raw) => (raw === RAW ? storedKey() : null) }))
    app.post("/people", async (c) => {
      const actorId = c.get("session")?.user.id
      await writeAudit(db, { workspaceId: "ws_1", actorId, action: "create", object: "person" })
      return c.body(null, 204)
    })
    await app.request("/people", { method: "POST", headers: { authorization: `Bearer ${RAW}` } })
    await app.request("/people", { method: "POST" })
    expect(rows.map((row) => [row.actorId, row.apiKeyId, row.apiKeyName, row.apiKeyHint])).toEqual([
      ["user_1", "key_1", "CI", "ucrm_sk_…kkkk"],
      [null, null, null, null],
    ])
  })

  test.each(["own", "workspace"] as const)(
    "carries the workspace's record visibility (%s)",
    async (rule) => {
      const app = new Hono<AppEnv>()
      app.use(
        publicApiKeyAuth({
          resolve: async () => storedKey(),
          loadRecordVisibility: async (workspaceId) => (workspaceId === "ws_1" ? rule : undefined),
        }),
      )
      app.get("/", (c) => c.json(c.get("session")))
      const res = await app.request("/", { headers: { authorization: `Bearer ${RAW}` } })
      expect(await res.json()).toMatchObject({
        workspaceId: "ws_1",
        recordVisibility: rule,
        via: "api_key",
      })
    },
  )

  test("until its maker has confirmed their address, it writes to no outsider", async () => {
    const statusOf = async (method: string, creatorConfirmed: boolean) => {
      const app = new Hono<AppEnv>()
      app.use(publicApiKeyAuth({ resolve: async () => storedKey({ creatorConfirmed }) }))
      app.all(
        "/",
        requireConfirmedEmail(() => true),
        (c) => c.text("ok"),
      )
      const headers = { authorization: `Bearer ${RAW}` }
      return (await app.request("/", { method, headers })).status
    }
    expect(await statusOf("POST", false)).toBe(403)
    expect(await statusOf("GET", false)).toBe(200)
    expect(await statusOf("POST", true)).toBe(200)
  })

  test.each([
    ["api", 200],
    ["mcp", 403],
    // Written by a newer release than this one: not ours to let in.
    ["something newer", 403],
  ])("a key with scope '%s' gets %i", async (scope, status) => {
    const app = new Hono<AppEnv>()
    app.use(publicApiKeyAuth({ resolve: async () => storedKey({ scope }) }))
    app.get("/", (c) => c.json(c.get("session")))
    const res = await app.request("/", { headers: { authorization: `Bearer ${RAW}` } })
    expect(res.status).toBe(status)
  })
})
