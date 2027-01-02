import { afterEach, describe, expect, test } from "bun:test"
import { writeAudit, type AuditDb } from "@unsealed-crm/database"
import type { McpRuntime } from "@unsealed-crm/mcp"
import { initObservability } from "@unsealed-crm/observability"
import { createApp, type AppDeps } from "../app"
import { RATE_LIMITS } from "../lib/rate-limit"

/**
 * Who may come in at `/mcp`. What a caller can do there is tested in
 * `packages/mcp`, and the whole way to the database in
 * `integration/mcp.integration.test.ts`.
 */

let nextKey = 0
/** A new one per test: the limits count per key for a whole minute. */
const freshKey = () => `ucrm_sk_${String((nextKey += 1)).padStart(43, "k")}`

function setup({
  role = "member",
  resolve,
  audit,
}: {
  role?: string
  resolve?: AppDeps["resolveApiKey"]
  audit?: McpRuntime["audit"]
} = {}) {
  const key = freshKey()
  const audited: Record<string, unknown>[] = []
  const runtime: McpRuntime = {
    reports: {
      describeObjects: () => [],
      execute: () => {
        throw new Error('Failed query: select "secret"')
      },
    },
    readRecord: async () => null,
    isMember: async () => true,
    search: { search: async () => ({ data: [], pagination: { nextCursor: null, limit: 20 } }) },
    governance: { requestAction: () => Promise.reject(new Error("not part of this test")) },
    audit: audit ?? (async (input) => void audited.push(input.after as Record<string, unknown>)),
    onAuditFailure: () => undefined,
    takeCall: async () => ({ allowed: true, retryAfterMs: 0 }),
    changeableObjects: [],
    approvalsUrl: "http://localhost:3000/app/ai/governance",
  }
  const app = createApp({
    mcpRuntime: runtime,
    resolveApiKey:
      resolve ??
      (async (raw) =>
        raw === key
          ? {
              id: "key_1",
              workspaceId: "ws_1",
              name: "Claude on my laptop",
              role,
              keyPrefix: "ucrm_sk",
              lastFour: "abcd",
              scope: "mcp",
              createdBy: "user_1",
              creatorConfirmed: true,
              expiresAt: null,
            }
          : null),
  })
  const call = (headers: Record<string, string> = {}, tool = "unsealed_crm_ping") =>
    app.request("/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization: `Bearer ${key}`,
        ...headers,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: tool, arguments: {} },
      }),
    })
  return { app, key, audited, call }
}

type Refusal = {
  jsonrpc: string
  id: null
  error: { message: string; data: { code: string; requestId: string } }
}
const refusalOf = async (response: Response) => (await response.json()) as Refusal

describe("/mcp", () => {
  afterEach(() => initObservability({ service: "api-test" }))

  test("a key gets in, with its role and its name", async () => {
    const { audited, call } = setup()
    const response = await call()
    expect(response.status).toBe(200)
    expect(response.headers.get("x-request-id")).toBeTruthy()
    const text = await response.text()
    expect(text).toContain("Claude on my laptop")
    expect(text).toContain("member")
    expect(audited[0]).toMatchObject({ clientId: "key_1", clientName: "Claude on my laptop" })
  })

  test("the audit log names the key, as it does for the rest of the API", async () => {
    const rows: Record<string, unknown>[] = []
    const db = {
      insert: () => ({
        values: (row: Record<string, unknown>) => ({ returning: async () => void rows.push(row) }),
      }),
    } as unknown as AuditDb
    const { call } = setup({ audit: async (input) => void (await writeAudit(db, input)) })
    await (await call()).text()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      source: "mcp",
      actorId: "user_1",
      apiKeyId: "key_1",
      apiKeyName: "Claude on my laptop",
      apiKeyHint: "ucrm_sk_…abcd",
    })
  })

  test("no key, a wrong key and a session token are all a 401 that says what to do", async () => {
    const { app, call } = setup()
    const missing = await app.request("/mcp", { method: "POST", body: "{}" })
    expect(missing.status).toBe(401)
    expect(missing.headers.get("www-authenticate")).toBe('Bearer realm="Unsealed CRM"')
    expect((await refusalOf(missing)).error.message).toContain("An API key is missing.")

    for (const token of [freshKey(), "a-session-token"]) {
      const wrong = await call({ authorization: `Bearer ${token}` })
      expect(wrong.status, token).toBe(401)
      expect(wrong.headers.get("www-authenticate")).toContain('error="invalid_token"')
      const refusal = await refusalOf(wrong)
      expect(refusal).toMatchObject({
        jsonrpc: "2.0",
        id: null,
        error: { data: { code: "UNAUTHORIZED" } },
      })
      expect(refusal.error.message).toContain("mistyped, revoked or expired")
      expect(refusal.error.data.requestId).toBe(wrong.headers.get("x-request-id") ?? "")
    }
  })

  test("the session cookie does not count here", async () => {
    const { app } = setup()
    const response = await app.request("/mcp", {
      method: "POST",
      headers: { cookie: "unsealed_crm_session=anything", "x-dev-session": "1" },
      body: "{}",
    })
    expect(response.status).toBe(401)
  })

  test("another website is refused before its key is looked at", async () => {
    let lookups = 0
    const { call } = setup({
      resolve: async () => {
        lookups += 1
        return null
      },
    })
    const response = await call({ origin: "https://evil.example" })
    expect(response.status).toBe(403)
    expect((await refusalOf(response)).error.data.code).toBe("CROSS_SITE_REQUEST")
    expect(response.headers.get("access-control-allow-origin")).toBeNull()
    expect(lookups).toBe(0)
  })

  test("an allowed website may ask, without cookies and with the protocol's headers", async () => {
    const { app, call } = setup()
    const origin = "http://localhost:3000"
    expect((await call({ origin })).status).toBe(200)
    const preflight = await app.request("/mcp", {
      method: "OPTIONS",
      headers: {
        origin,
        "access-control-request-method": "POST",
        "access-control-request-headers": "authorization,content-type,mcp-protocol-version",
      },
    })
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get("access-control-allow-headers")).toContain("mcp-protocol-version")
    expect(preflight.headers.get("access-control-allow-credentials")).toBeNull()
  })

  test("a database that does not answer is a 503, not a wrong key", async () => {
    initObservability({ service: "api-test", write: () => undefined })
    const { call } = setup({ resolve: () => Promise.reject(new Error("ECONNREFUSED 10.0.0.5")) })
    const response = await call()
    expect(response.status).toBe(503)
    expect(await response.text()).not.toContain("10.0.0.5")
  })

  test("a failure inside a call is logged, and told without its text", async () => {
    const lines: string[] = []
    initObservability({ service: "api-test", write: (line) => void lines.push(line) })
    const { call } = setup()
    const text = await (await call({}, "unsealed_crm_list_people")).text()
    expect(text).toContain("Something went wrong in Unsealed CRM")
    expect(text).not.toContain("secret")
    expect(lines.join("\n")).toContain("mcp_call_failed")
  })

  test("too many requests with one key are a 429 with Retry-After", async () => {
    const { call } = setup()
    let response = await call()
    for (let n = 0; n < RATE_LIMITS.apiKey.maxAttempts; n++) response = await call()
    expect(response.status).toBe(429)
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0)
    expect((await refusalOf(response)).error.data.code).toBe("RATE_LIMITED")
  })

  test("opened in a browser it says what it is for", async () => {
    const { app } = setup()
    const response = await app.request("/mcp")
    expect(response.status).toBe(405)
    expect((await refusalOf(response)).error.message).toContain("AI assistants")
  })
})
