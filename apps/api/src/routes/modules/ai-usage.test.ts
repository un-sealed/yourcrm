import { beforeEach, describe, expect, test } from "bun:test"
import type { Session, WorkspaceRole } from "@unsealed-crm/auth"
import { createAiUsageService, type AiUsageStore } from "@unsealed-crm/crm/src/ai-usage"
import { createApiClient, makeSession } from "@unsealed-crm/testing"
import { Hono } from "hono"
import type { AppEnv } from "../../hono-env"
import { createRoutes } from "./ai-usage"
import { createRoutes as createSystemRoutes } from "./system-ai-usage"

const ACME = "11111111-1111-4111-8111-111111111111"
const OTHER = "22222222-2222-4222-8222-222222222222"

function setup() {
  const session: { current: Session | null } = { current: null }
  const rows = new Map([
    [ACME, { workspaceName: "Acme", usedTokens: 750, overrideTokens: null as number | null }],
    [OTHER, { workspaceName: "Other", usedTokens: 5, overrideTokens: 0 as number | null }],
  ])
  const audits: unknown[] = []
  const read: AiUsageStore["readWorkspace"] = async (workspaceId) => {
    const row = rows.get(workspaceId)
    return row ? { workspaceId, ...row } : null
  }
  const service = createAiUsageService({
    store: {
      readWorkspace: read,
      listWorkspaces: async () => ({
        data: [...rows].map(([workspaceId, row]) => ({ workspaceId, ...row })),
        nextCursor: null,
      }),
      setLimit: async (workspaceId, limit) => {
        const row = rows.get(workspaceId)
        if (row) row.overrideTokens = limit
      },
    },
    defaultMonthlyTokenLimit: 1000,
    audit: async (input) => {
      audits.push(input)
    },
    now: () => new Date("2027-01-31T23:59:59Z"),
  })
  const app = new Hono<AppEnv>()
  app.use("*", async (c, next) => {
    c.set("session", session.current)
    await next()
  })
  app.route("/api/v1/ai/usage", createRoutes({ service }))
  app.route("/api/v1/system/ai-usage", createSystemRoutes({ service }))
  const signIn = (role: WorkspaceRole, systemRole: string | null = null) => {
    const base = makeSession({ role })
    session.current = {
      ...base,
      workspaceId: ACME,
      memberships: [{ ...base.memberships?.[0], workspaceId: ACME, role }],
      user: { ...base.user, systemRole },
    } as Session
  }
  return { api: createApiClient({ app }), signIn, audits, session }
}

describe("routes/ai-usage", () => {
  let t: ReturnType<typeof setup>
  beforeEach(() => {
    t = setup()
  })

  test("a workspace admin sees used, limit and reset date, and nothing else", async () => {
    t.signIn("admin")
    const res = await t.api.get("/api/v1/ai/usage")
    expect(res.status).toBe(200)
    expect(res.body).toEqual({
      data: {
        usedTokens: 750,
        limitTokens: 1000,
        remainingTokens: 250,
        exhausted: false,
        periodStart: "2027-01-01T00:00:00.000Z",
        resetsAt: "2027-02-01T00:00:00.000Z",
      },
    })
  })

  test("members get 403, visitors 401", async () => {
    t.signIn("member")
    expect((await t.api.get("/api/v1/ai/usage")).status).toBe(403)
    t.session.current = null
    expect((await t.api.get("/api/v1/ai/usage")).status).toBe(401)
  })

  test("only a system admin lists workspaces or changes an allowance", async () => {
    t.signIn("owner")
    expect((await t.api.get("/api/v1/system/ai-usage")).status).toBe(403)
    const body = { monthlyTokenLimit: 5 }
    expect((await t.api.put(`/api/v1/system/ai-usage/${ACME}`, body)).status).toBe(403)

    t.signIn("viewer", "system_admin")
    const list = await t.api.get("/api/v1/system/ai-usage")
    expect(list.status).toBe(200)
    expect(list.body).toMatchObject({
      data: [
        { workspaceName: "Acme", limitTokens: 1000, overrideTokens: null },
        { workspaceName: "Other", limitTokens: null, overrideTokens: 0, defaultLimitTokens: 1000 },
      ],
      pagination: { nextCursor: null, limit: 25 },
    })
  })

  test("an override replaces the default, is audited, and null removes it", async () => {
    t.signIn("viewer", "system_admin")
    const put = (limit: unknown, id = ACME) =>
      t.api.put(`/api/v1/system/ai-usage/${id}`, { monthlyTokenLimit: limit })
    expect((await put(500)).body).toMatchObject({
      data: { limitTokens: 500, overrideTokens: 500, remainingTokens: 0, exhausted: true },
    })
    expect(t.audits).toEqual([
      expect.objectContaining({
        action: "set_ai_limit",
        recordId: ACME,
        before: { monthlyTokenLimit: null },
        after: { monthlyTokenLimit: 500 },
      }),
    ])
    expect((await put(0)).body).toMatchObject({ data: { limitTokens: null, exhausted: false } })
    expect((await put(null)).body).toMatchObject({ data: { limitTokens: 1000 } })
  })

  test("bad numbers are 400, unknown workspaces 404", async () => {
    t.signIn("viewer", "system_admin")
    const put = (limit: unknown, id: string) =>
      t.api.put(`/api/v1/system/ai-usage/${id}`, { monthlyTokenLimit: limit })
    for (const limit of [-1, 1.5, "10", undefined]) {
      expect((await put(limit, ACME)).status).toBe(400)
    }
    expect((await put(10, "33333333-3333-4333-8333-333333333333")).status).toBe(404)
    expect((await put(10, "not-a-uuid")).status).toBe(404)
  })
})
