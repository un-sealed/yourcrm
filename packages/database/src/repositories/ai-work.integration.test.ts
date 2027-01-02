import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { drizzle } from "drizzle-orm/postgres-js"
import postgres from "postgres"
import type { Database } from "../client"
import { createAiAgentsRepository } from "./ai-agents-repository"
import { createAiGovernanceRepository } from "./ai-governance-repository"
import { createAiRepository } from "./ai-repository"
import { createAiUsageRepository } from "./ai-usage-repository"
import { createConversationIntelligenceRepository } from "./conversation-intelligence-repository"
import { takenValueOf } from "../taken-values"

/**
 * The parts of the AI repositories that are promises of Postgres, not of
 * TypeScript: one worker per run, leases by the database clock, a meter that
 * loses no update, and lists that page.
 *
 * Runs only when `TEST_DATABASE_URL` names a MIGRATED database, for example
 * `TEST_DATABASE_URL=$DATABASE_URL bun test ai-work.integration`. It works in
 * a workspace of its own and deletes that at the end.
 */
const url = process.env.TEST_DATABASE_URL
const MONTH = "2027-01-01"

describe.skipIf(!url)("AI work on a real database", () => {
  const sql = postgres(url ?? "postgres://unused", { max: 8 })
  const db = drizzle(sql) as unknown as Database
  const agents = createAiAgentsRepository()
  const analyses = createConversationIntelligenceRepository()
  const usage = createAiUsageRepository()
  const governance = createAiGovernanceRepository()
  const workspaceId = crypto.randomUUID()
  const actorId = crypto.randomUUID()
  let agentId: string

  beforeAll(async () => {
    await sql`INSERT INTO workspaces (id, name, slug)
              VALUES (${workspaceId}, 'AI work test', ${`ai-work-${workspaceId}`})`
    const agent = await agents.create(db, workspaceId, {
      name: "Counter",
      instructions: "Count.",
      tools: [],
      triggerType: "manual",
      ownerId: actorId,
    })
    agentId = agent.id
  })

  afterAll(async () => {
    await sql`DELETE FROM ai_agent_runs WHERE workspace_id = ${workspaceId}`
    await sql`DELETE FROM ai_agents WHERE workspace_id = ${workspaceId}`
    await sql`DELETE FROM ai_action_requests WHERE workspace_id = ${workspaceId}`
    await sql`DELETE FROM ai_policies WHERE workspace_id = ${workspaceId}`
    for (const table of ["tasks", "activities", "deals", "leads", "people", "companies"]) {
      await sql`DELETE FROM ${sql(table)} WHERE workspace_id = ${workspaceId}`
    }
    await sql`DELETE FROM conversation_analyses WHERE workspace_id = ${workspaceId}`
    await sql`DELETE FROM call_transcripts WHERE workspace_id = ${workspaceId}`
    await sql`DELETE FROM ai_messages WHERE workspace_id = ${workspaceId}`
    await sql`DELETE FROM ai_conversations WHERE workspace_id = ${workspaceId}`
    await sql`DELETE FROM workspaces WHERE id = ${workspaceId}`
    await sql.end()
  })

  beforeEach(async () => {
    await sql`DELETE FROM ai_agent_runs WHERE workspace_id = ${workspaceId}`
  })

  const newRun = async () => {
    const { run } = await agents.createRun(db, workspaceId, {
      agentId,
      triggerType: "manual",
      triggerEventId: crypto.randomUUID(),
    })
    return run.id
  }
  const claim = { status: "running", leaseSeconds: 120 }
  const expire = (id: string) =>
    sql`UPDATE ai_agent_runs SET lease_expires_at = NOW() - INTERVAL '1 second' WHERE id = ${id}`
  const mine = <T extends { workspaceId: string }>(rows: T[]) =>
    rows.filter((row) => row.workspaceId === workspaceId)

  test("of many workers exactly one starts a run", async () => {
    const id = await newRun()
    const claims = await Promise.all(
      Array.from({ length: 8 }, () => agents.updateRun(db, workspaceId, id, "queued", claim)),
    )
    expect(claims.filter((run) => run !== null)).toHaveLength(1)
  })

  test("a name or a rule that is taken is a conflict people can read", async () => {
    const agent = { instructions: "x", tools: [], triggerType: "manual" }
    const other = await agents.create(db, workspaceId, { ...agent, name: "Other" })
    // What the API tells the person, from the error the database raised.
    const taken = (work: Promise<unknown>) => work.then(() => null, takenValueOf)
    const name = { field: "name", message: "An agent with this name already exists." }
    expect(await taken(agents.create(db, workspaceId, { ...agent, name: "Counter" }))).toEqual(name)
    expect(await taken(agents.update(db, workspaceId, other.id, { name: "Counter" }))).toEqual(name)

    const rule = { objectType: "deal", action: "update" }
    await governance.createPolicy(db, workspaceId, rule)
    const deletion = await governance.createPolicy(db, workspaceId, { ...rule, action: "delete" })
    const scope = { field: "action", message: expect.stringContaining("already a policy") }
    expect(await taken(governance.createPolicy(db, workspaceId, rule))).toEqual(scope)
    expect(
      await taken(governance.updatePolicy(db, workspaceId, deletion.id, { action: "update" })),
    ).toEqual(scope)
  })

  test("of many deliveries of one transcript exactly one is stored", async () => {
    const delivery = {
      subjectType: "call",
      subjectId: crypto.randomUUID(),
      source: "provider",
      providerId: "notetaker",
      externalId: "delivered-often",
      text: "hello",
    }
    const stored = await Promise.all(
      Array.from({ length: 6 }, () => analyses.createTranscript(db, workspaceId, delivery)),
    )
    expect(stored.filter((row) => row !== null)).toHaveLength(1)
  })

  test("a live run cannot be closed as abandoned; a dead one is closed once", async () => {
    const id = await newRun()
    await agents.updateRun(db, workspaceId, id, "queued", claim)
    const close = () =>
      agents.updateRun(db, workspaceId, id, "abandoned", {
        status: "failed",
        errorCode: "AI_AGENT_INTERRUPTED",
      })
    expect(await close()).toBeNull()

    await expire(id)
    const closed = await Promise.all([close(), close()])
    expect(closed.filter((run) => run !== null)).toHaveLength(1)
    // The worker that was only slow comes back and must not overwrite that.
    expect(
      await agents.updateRun(db, workspaceId, id, "running", { status: "succeeded" }),
    ).toBeNull()
    const stored = await agents.findRunById(db, workspaceId, id)
    expect(stored).toMatchObject({ status: "failed", leaseExpiresAt: null })
  })

  test("a run from before leases existed counts as abandoned", async () => {
    const id = await newRun()
    await sql`UPDATE ai_agent_runs SET status = 'running' WHERE id = ${id}`
    expect(
      await agents.updateRun(db, workspaceId, id, "abandoned", { status: "failed" }),
    ).not.toBeNull()
  })

  test("only lost and abandoned runs are stuck, and only for their workspace", async () => {
    const [fresh, lost, live, dead] = [
      await newRun(),
      await newRun(),
      await newRun(),
      await newRun(),
    ]
    await sql`UPDATE ai_agent_runs SET created_at = NOW() - INTERVAL '11 minutes' WHERE id = ${lost}`
    await agents.updateRun(db, workspaceId, live, "queued", claim)
    await agents.updateRun(db, workspaceId, dead, "queued", claim)
    await expire(dead)
    const stuck = mine(await agents.listStuckRuns(db, { queuedForSeconds: 600, limit: 500 }))
    expect(new Set(stuck.map((run) => run.id))).toEqual(new Set([lost, dead]))
    expect(stuck.map((run) => run.id)).not.toContain(fresh)
  })

  test("the run list pages to its end without gaps or repeats", async () => {
    const ids = new Set<string>()
    for (let i = 0; i < 5; i += 1) ids.add(await newRun())
    // The same instant for all: the id has to break the tie.
    await sql`UPDATE ai_agent_runs SET created_at = '2027-01-01' WHERE workspace_id = ${workspaceId}`
    for (const order of ["asc", "desc"] as const) {
      const seen: string[] = []
      let cursor: string | undefined
      do {
        const page = await agents.searchRuns(db, { workspaceId, limit: 2, order, cursor })
        seen.push(...page.data.map((run) => run.id))
        cursor = page.pagination.nextCursor ?? undefined
      } while (cursor !== undefined)
      expect(seen).toHaveLength(5)
      expect(new Set(seen)).toEqual(ids)
    }
  })

  test("an analysis follows the same rules", async () => {
    const create = (input: { status: string; leaseSeconds?: number }) =>
      analyses.createAnalysis(
        db,
        workspaceId,
        {
          subjectType: "call",
          subjectId: crypto.randomUUID(),
          analysisType: "summary",
          requestedBy: actorId,
          ...input,
        },
        actorId,
      )
    const queued = await create({ status: "queued" })
    const claims = await Promise.all(
      Array.from({ length: 4 }, () =>
        analyses.updateAnalysis(db, workspaceId, queued.id, "queued", claim),
      ),
    )
    expect(claims.filter((row) => row !== null)).toHaveLength(1)

    const live = await create({ status: "running", leaseSeconds: 120 })
    const dead = await create({ status: "running", leaseSeconds: -1 })
    const stuck = mine(await analyses.listStuckAnalyses(db, { queuedForSeconds: 600, limit: 500 }))
    expect(stuck.map((row) => row.id)).toEqual([dead.id])
    expect(stuck[0]?.requestedBy).toBe(actorId)
    const abandoned = (id: string) =>
      analyses.updateAnalysis(db, workspaceId, id, "abandoned", { status: "failed" })
    expect(await abandoned(live.id)).toBeNull()
    expect((await abandoned(dead.id))?.leaseExpiresAt).toBeNull()
  })

  test("the meter adds up under concurrency, per month and across people", async () => {
    const other = crypto.randomUUID()
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        usage.addTokens(db, {
          workspaceId,
          month: MONTH,
          actorId: i % 2 === 0 ? actorId : other,
          tokens: 10,
        }),
      ),
    )
    await usage.addTokens(db, { workspaceId, month: "2026-12-01", actorId, tokens: 999 })
    const read = () => usage.readWorkspace(db, workspaceId, MONTH)
    expect(await read()).toMatchObject({ usedTokens: 200, overrideTokens: null })

    await usage.setLimit(db, workspaceId, 5_000_000_000, actorId)
    expect((await read())?.overrideTokens).toBe(5_000_000_000)
    await usage.setLimit(db, workspaceId, null)
    expect((await read())?.overrideTokens).toBeNull()
    expect(await usage.readWorkspace(db, crypto.randomUUID(), MONTH)).toBeNull()
  })

  test("requests are counted once each and start over when the window ends", async () => {
    const person = { workspaceId, month: "2026-11-01", actorId, windowSeconds: 300 }
    const counts = await Promise.all(
      Array.from({ length: 10 }, () => usage.countRequest(db, person)),
    )
    expect(counts.map(({ count }) => count).sort((a, b) => a - b)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ])
    expect(counts[0]?.secondsLeft).toBeWithin(1, 301)
    await sql`UPDATE ai_usage SET window_started_at = NOW() - INTERVAL '301 seconds'
              WHERE workspace_id = ${workspaceId} AND month = '2026-11-01'`
    expect((await usage.countRequest(db, person)).count).toBe(1)
  })

  test("a long conversation is read from its newest end, oldest first", async () => {
    const ai = createAiRepository()
    const conversation = await ai.createConversation(db, workspaceId, { title: "Long" }, actorId)
    for (let i = 0; i < 6; i += 1) {
      const role = ["user", "assistant", "tool"][i % 3] ?? "user"
      await ai.appendMessage(db, workspaceId, {
        conversationId: conversation.id,
        role,
        // The assistant turn that only asks for a lookup has no text.
        content: i === 1 ? "" : `message ${String(i)}`,
      })
    }
    const read = async (opts: { limit?: number; proseOnly?: boolean }) =>
      (await ai.listMessages(db, workspaceId, conversation.id, opts)).map((row) => row.content)
    expect(await read({ limit: 2 })).toEqual(["message 4", "message 5"])
    expect(await read({ proseOnly: true })).toEqual(["message 0", "message 3", "message 4"])
    expect(await read({ proseOnly: true, limit: 2 })).toEqual(["message 3", "message 4"])
  })

  test("a proposed change is visible to whoever may open the record", async () => {
    const me = crypto.randomUUID()
    const somebody = crypto.randomUUID()
    const tables = [
      ["person", "people", { first_name: "Ada" }],
      ["company", "companies", { name: "Acme" }],
      ["deal", "deals", { name: "Big one" }],
      ["lead", "leads", { first_name: "Lin" }],
      ["task", "tasks", { title: "Call" }],
      ["activity", "activities", { title: "Call" }],
    ] as const
    const request = (objectType: string, recordId: string | null, by = somebody) =>
      governance.createRequest(
        db,
        workspaceId,
        {
          actorId: by,
          objectType,
          recordId,
          action: recordId === null ? "create" : "update",
          before: { title: "a" },
          after: { title: "b" },
          rationale: "because",
        } as Parameters<typeof governance.createRequest>[2],
        by,
      )

    const expected: string[] = []
    for (const [objectType, table, values] of tables) {
      for (const owner of [me, somebody]) {
        const row = { ...values, workspace_id: workspaceId, owner_id: owner, created_by: somebody }
        const [record] = await sql`INSERT INTO ${sql(table)} ${sql(row)} RETURNING id`
        const { id } = await request(objectType, String(record?.id))
        if (owner === me) expected.push(id)
      }
    }
    const [mine] = await sql`SELECT id FROM people WHERE workspace_id = ${workspaceId}
                             AND owner_id = ${me}`
    expected.push((await request("task", null, me)).id)
    await request("task", null)
    // Not a uuid, a type without an owner rule, and my record under a wrong type.
    await request("person", "not-a-uuid")
    await request("ticket", String(mine?.id))
    await request("deal", String(mine?.id))

    const ids = async (visibleTo: string | null) =>
      (await governance.searchRequests(db, { workspaceId, limit: 100, visibleTo })).data
        .map((row) => row.id)
        .sort()
    expect(await ids(me)).toEqual([...expected].sort())
    const all = await ids(null)
    expect(all).toHaveLength(17)
    for (const id of all) {
      const found = await governance.findRequestById(db, workspaceId, id, me)
      expect(found !== null).toBe(expected.includes(id))
    }
  })
})
