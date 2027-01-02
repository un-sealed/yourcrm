import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { auditEvents, closeDb, getDb, type Database } from "@unsealed-crm/database"
import {
  createMigratedDatabase,
  TEST_DATABASE_URL,
  type ScratchDatabase,
} from "@unsealed-crm/database/src/integration/scratch-database"
import { credentials, memberships, users, workspaces } from "@unsealed-crm/database/src/schema"
import { and, eq } from "drizzle-orm"
import { createApp } from "../app"

/**
 * An AI assistant at `/mcp`, from the official client to the tables and back:
 * real keys, roles, visibility rules, approvals and audit rows.
 *
 * Runs only when `TEST_DATABASE_URL` names a Postgres server. It works in a
 * database of its own, which it drops afterwards.
 */

const WEB = "http://localhost:3000"
const PASSWORD = "a long enough password"

type Answer = {
  isError: boolean
  value: {
    rows?: Record<string, unknown>[]
    applied?: boolean
    error?: { code: string; message: string }
  }
}
type Row = { id: string; title?: string | null; notes?: string | null }
type ActionRequest = { id: string; recordId: string | null; applied?: boolean }
type Person = { id: string; cookie: string }
type IssuedKey = { key: string; apiKey: { id: string; name: string } }

describe.skipIf(!TEST_DATABASE_URL)("AI assistants at /mcp, down to the database", () => {
  let scratch: ScratchDatabase
  let db: Database
  let app: ReturnType<typeof createApp>

  const here = crypto.randomUUID()
  const elsewhere = crypto.randomUUID()
  let owner: Person
  let colleague: Person
  let stranger: Person
  /** One record of each: the owner's, the colleague's, another workspace's. */
  let ada: string
  let bea: string
  let zoe: string

  async function signedIn(workspaceId: string, role: string): Promise<Person> {
    const id = crypto.randomUUID()
    const email = `${id}@example.test`
    await db.insert(users).values({ id, email, name: role, emailVerifiedAt: new Date() })
    await db.insert(memberships).values({ workspaceId, userId: id, role })
    await db.insert(credentials).values({
      userId: id,
      passwordHash: await Bun.password.hash(PASSWORD, { algorithm: "argon2id", timeCost: 1 }),
    })
    const login = await app.request("/api/v1/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json", origin: WEB },
      body: JSON.stringify({ email, password: PASSWORD }),
    })
    return { id, cookie: login.headers.get("set-cookie")?.split(";")[0] ?? "" }
  }

  /** What a person does in the web app. */
  async function as<Data = Row>(person: Person, method: string, path: string, body?: unknown) {
    const res = await app.request(`/api/v1${path}`, {
      method,
      headers: { "content-type": "application/json", origin: WEB, cookie: person.cookie },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    return { status: res.status, data: ((await res.json()) as { data: Data }).data }
  }

  async function keyOf(person: Person, role: string, scope = "mcp"): Promise<IssuedKey> {
    const name = `${role} ${crypto.randomUUID().slice(0, 8)}`
    return (await as<IssuedKey>(person, "POST", "/api-webhooks/keys", { name, role, scope })).data
  }

  async function connect(key: string): Promise<Client> {
    const client = new Client({ name: "integration", version: "1" })
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${WEB}/mcp`), {
        fetch: async (url, init) => app.request(String(url), init),
        requestInit: { headers: { authorization: `Bearer ${key}` } },
      }),
    )
    return client
  }

  async function call(key: string, tool: string, args: object = {}): Promise<Answer> {
    const client = await connect(key)
    const result = await client.callTool({
      name: `unsealed_crm_${tool}`,
      arguments: args as Record<string, unknown>,
    })
    await client.close()
    const [first] = result.content as { text: string }[]
    return { isError: result.isError === true, value: JSON.parse(first!.text) }
  }

  const namesSeenBy = async (key: string) =>
    (await call(key, "list_people", { limit: 50 })).value.rows!.map((row) => row.firstName).sort()

  const suggest = (key: string, recordId: string, after: object) =>
    call(key, "propose_update_record", {
      objectType: "person",
      recordId,
      after,
      rationale: "New business card",
    })
  const suggestTitle = (key: string, recordId: string, title: string) =>
    suggest(key, recordId, { title })

  const waiting = async (person: Person) =>
    (await as<ActionRequest[]>(person, "GET", "/ai/governance/requests?status=pending")).data

  beforeAll(async () => {
    scratch = await createMigratedDatabase()
    await closeDb()
    db = getDb(scratch.url)
    app = createApp()
    await db.insert(workspaces).values([
      { id: here, name: "Here", slug: "here" },
      { id: elsewhere, name: "Elsewhere", slug: "elsewhere" },
    ])
    owner = await signedIn(here, "owner")
    colleague = await signedIn(here, "admin")
    stranger = await signedIn(elsewhere, "owner")
    const add = async (person: Person, firstName: string) =>
      (
        await as(person, "POST", "/people", {
          firstName,
          lastName: "Example",
          title: "Engineer",
          ownerId: person.id,
        })
      ).data.id
    ada = await add(owner, "Ada")
    bea = await add(colleague, "Bea")
    zoe = await add(stranger, "Zoe")
  }, 60_000)

  afterAll(async () => {
    await closeDb()
    await scratch?.drop()
  })

  test("finds what the workspace holds, and nothing of another one", async () => {
    const { key } = await keyOf(owner, "admin")
    const client = await connect(key)
    expect((await client.listTools()).tools.map((tool) => tool.name)).toContain(
      "unsealed_crm_query_records",
    )
    await client.close()

    expect(await namesSeenBy(key)).toEqual(["Ada", "Bea"])
    const counted = await call(key, "query_records", {
      objectType: "person",
      aggregations: [{ fn: "count" }],
    })
    expect(JSON.stringify(counted.value.rows)).toContain("2")
    expect(JSON.stringify((await call(key, "search", { query: "Ada Example" })).value)).toContain(
      ada,
    )
    expect(
      JSON.stringify((await call(key, "search", { query: "Zoe Example" })).value),
    ).not.toContain(zoe)
  })

  test("finds records by what they lack and by a part of their id", async () => {
    const { key } = await keyOf(owner, "admin")
    const found = async (operator: string, field: string, value?: string) => {
      const filters = [{ field, operator, ...(value === undefined ? {} : { value }) }]
      return (await call(key, "list_people", { filters })).value.rows?.map((row) => row.firstName)
    }
    expect((await found("isEmpty", "companyId"))?.sort()).toEqual(["Ada", "Bea"])
    expect(await found("isNotEmpty", "companyId")).toEqual([])
    expect(await found("startsWith", "id", ada.slice(0, 13))).toEqual(["Ada"])
  })

  test("follows the workspace's visibility rule, like a person with that role", async () => {
    const { key } = await keyOf(owner, "member")
    expect(await namesSeenBy(key)).toEqual(["Ada"])

    await as(owner, "PATCH", "/settings/workspace", { recordVisibility: "workspace" })
    expect(await namesSeenBy(key)).toEqual(["Ada", "Bea"])

    await as(owner, "PATCH", "/settings/workspace", { recordVisibility: "own" })
    expect(await namesSeenBy(key)).toEqual(["Ada"])
  })

  test("a suggestion waits with the true old value until somebody else approves it", async () => {
    const { key, apiKey } = await keyOf(owner, "member")
    const suggested = await suggestTitle(key, ada, "Head of Engineering")
    expect(suggested).toMatchObject({ isError: false, value: { applied: false } })

    const request = (await waiting(colleague)).find((row) => row.recordId === ada)!
    expect(request).toMatchObject({
      status: "pending",
      before: { title: "Engineer" },
      after: { title: "Head of Engineering" },
      agentId: apiKey.id,
    })
    expect((await as(owner, "GET", `/people/${ada}`)).data.title).toBe("Engineer")

    const approve = (person: Person) =>
      as<ActionRequest>(person, "POST", `/ai/governance/requests/${request.id}/approve`, {})
    expect((await approve(owner)).status).toBe(403)
    expect(await approve(colleague)).toMatchObject({ status: 200, data: { applied: true } })
    expect((await as(owner, "GET", `/people/${ada}`)).data.title).toBe("Head of Engineering")
  })

  test("notes are shown before they are replaced, and undoing brings them back", async () => {
    const notes = "Allergic to nuts. Never call before ten."
    expect((await as(owner, "PATCH", `/people/${ada}`, { notes })).status).toBe(200)
    const { key } = await keyOf(owner, "member")
    await suggest(key, ada, { notes: "Likes tea" })
    const request = (await waiting(colleague)).find((row) => row.recordId === ada)!
    // No report knows this field, so the assistant could not have read it either.
    expect(request).toMatchObject({ before: { notes }, after: { notes: "Likes tea" } })

    const decide = (step: string) =>
      as(colleague, "POST", `/ai/governance/requests/${request.id}/${step}`, {})
    expect((await decide("approve")).status).toBe(200)
    expect((await as(owner, "GET", `/people/${ada}`)).data.notes).toBe("Likes tea")
    expect((await decide("revert")).status).toBe(200)
    expect((await as(owner, "GET", `/people/${ada}`)).data.notes).toBe(notes)
  })

  test("an id that leads nowhere is refused before anybody has to look at it", async () => {
    const { key } = await keyOf(owner, "admin")
    const before = (await waiting(colleague)).length
    const foreign = await as(stranger, "POST", "/companies", { name: "Elsewhere Ltd" })
    expect(foreign.status).toBe(201)
    for (const after of [
      { companyId: "Acme" },
      { companyId: foreign.data.id },
      { ownerId: "Sarah" },
      { ownerId: stranger.id },
    ]) {
      const { isError, value } = await suggest(key, ada, after)
      expect(isError, JSON.stringify(after)).toBe(true)
      expect(["BAD_REQUEST", "NOT_FOUND"]).toContain(value.error?.code ?? "none")
    }
    expect((await waiting(colleague)).length).toBe(before)
    expect((await suggest(key, ada, { ownerId: colleague.id })).isError).toBe(false)
  })

  test("a policy that applies AI changes by itself does not cover outside assistants", async () => {
    const policy = await as(owner, "POST", "/ai/governance/policies", {
      objectType: "person",
      action: "update",
      mode: "auto_apply",
    })
    expect(policy.status).toBe(201)
    const { key } = await keyOf(owner, "admin")
    expect(await suggestTitle(key, bea, "Director")).toMatchObject({
      isError: false,
      value: { applied: false },
    })
    expect((await as(owner, "GET", `/people/${bea}`)).data.title).toBe("Engineer")
  })

  test("records out of reach and records that do not exist get the same refusal", async () => {
    const { key } = await keyOf(owner, "member")
    const before = (await waiting(colleague)).length
    const refusals = await Promise.all(
      // Another workspace's, a colleague's while the rule is `own`, nobody's.
      [zoe, bea, crypto.randomUUID()].map((id) => suggestTitle(key, id, "Mine now")),
    )
    for (const refusal of refusals) {
      expect(refusal.isError).toBe(true)
      expect(refusal.value.error?.message).toBeTruthy()
      expect(refusal.value.error?.message).toBe(refusals[0]!.value.error?.message)
    }
    expect((await waiting(colleague)).length).toBe(before)
    expect(await waiting(stranger)).toEqual([])
  })

  test("another workspace's key sees its own records only", async () => {
    const { key } = await keyOf(stranger, "owner")
    expect(await namesSeenBy(key)).toEqual(["Zoe"])
    const byId = await call(key, "query_records", {
      objectType: "person",
      columns: ["id", "firstName"],
      filters: [{ field: "id", operator: "eq", value: ada }],
    })
    expect(byId.value.rows).toEqual([])
  })

  test("a viewer's key reads and cannot suggest", async () => {
    const { key } = await keyOf(owner, "viewer")
    expect(await namesSeenBy(key)).toEqual(["Ada"])
    expect(await suggestTitle(key, ada, "Viewer")).toMatchObject({
      isError: true,
      value: { error: { code: "FORBIDDEN" } },
    })
  })

  test("a revoked key stops working at once", async () => {
    const { key, apiKey } = await keyOf(owner, "member")
    const client = await connect(key)
    await as(owner, "DELETE", `/api-webhooks/keys/${apiKey.id}`)
    await expect(client.listTools()).rejects.toThrow("This API key does not work")
    await expect(connect(key)).rejects.toThrow("This API key does not work")
  })

  test("a key for assistants cannot go around the approval through the API", async () => {
    const change = (key: string) =>
      app.request(`/api/v1/people/${ada}`, {
        method: "PATCH",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({ title: "Changed directly" }),
      })
    expect((await change((await keyOf(owner, "owner")).key)).status).toBe(403)
    expect((await as(owner, "GET", `/people/${ada}`)).data.title).not.toBe("Changed directly")
    // The same request with a full key, to know that it is the scope that stopped it.
    expect((await change((await keyOf(owner, "owner", "api")).key)).status).toBe(200)
  })

  test("the audit log names the key behind every call", async () => {
    const { key, apiKey } = await keyOf(owner, "viewer")
    await call(key, "list_people", { limit: 1 })
    await suggestTitle(key, ada, "Viewer")
    const rows = await db
      .select()
      .from(auditEvents)
      .where(and(eq(auditEvents.object, "mcp_tool"), eq(auditEvents.workspaceId, here)))
    const calls = rows
      .map((row) => ({ ...row, after: row.after as Record<string, unknown> }))
      .filter((row) => row.after.clientId === apiKey.id)
    expect(calls.map((row) => [row.after.tool, row.after.outcome]).sort()).toEqual([
      ["unsealed_crm_list_people", "succeeded"],
      ["unsealed_crm_propose_update_record", "denied"],
    ])
    for (const row of calls) {
      expect(row).toMatchObject({ source: "mcp", actorId: owner.id, action: "tool_call" })
      expect(row.after.clientName).toBe(apiKey.name)
    }
  })
})
