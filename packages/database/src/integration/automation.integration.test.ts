import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import postgres from "postgres"
import { closeDb, getDb, type Database } from "../client"
import { createAutomationRepository } from "../repositories/automation-repository"
import { createMigratedDatabase, TEST_DATABASE_URL, type ScratchDatabase } from "./scratch-database"

/** What automations rely on and only Postgres can confirm. */
describe.skipIf(!TEST_DATABASE_URL)("automations (integration)", () => {
  const WS = randomUUID()
  const OTHER_WS = randomUUID()
  const repo = createAutomationRepository()
  let database: ScratchDatabase
  let admin: postgres.Sql
  let db: Database

  beforeAll(async () => {
    database = await createMigratedDatabase()
    admin = postgres(database.url, { max: 1 })
    db = getDb(database.url)
    await admin`
      INSERT INTO workspaces (id, name, slug)
      VALUES (${WS}, 'A', 'automation-a'), (${OTHER_WS}, 'B', 'automation-b')`
  })
  afterAll(async () => {
    await closeDb()
    await admin?.end({ timeout: 5 })
    await database?.drop()
  })

  const newWorkflow = async () => {
    const workflow = await repo.create(db, WS, {
      name: "Welcome",
      triggerEvent: "person.created",
      actions: [{ type: "notify", title: "Hello" }],
    })
    await repo.update(db, WS, workflow.id, { status: "enabled" })
    return workflow.id
  }
  const statusOf = async (id: string) => (await repo.findById(db, WS, id))?.status ?? null

  test("a deleted automation comes back switched off", async () => {
    const id = await newWorkflow()
    await repo.softDelete(db, WS, id)
    await repo.restore(db, OTHER_WS, id)
    expect(await statusOf(id)).toBeNull()

    await repo.restore(db, WS, id)
    expect(await statusOf(id)).toBe("disabled")
    expect(await repo.listEnabledByTrigger(db, WS, "person.created")).toEqual([])
  })

  test("restoring an automation that was never deleted leaves it on", async () => {
    const id = await newWorkflow()
    await repo.restore(db, WS, id)
    expect(await statusOf(id)).toBe("enabled")
  })

  const tagsNamed = async (name: string) =>
    (await admin`SELECT id FROM tags WHERE workspace_id = ${WS} AND lower(name) = lower(${name})`)
      .length

  test("runs that need the same new tag at the same moment share one", async () => {
    // Open the connections first, or the first run is done before the second starts.
    await Promise.all(Array.from({ length: 8 }, () => db.execute("select pg_sleep(0.05)")))
    const attached = await Promise.all(
      Array.from({ length: 8 }, () =>
        repo.attachTagByName(db, WS, { entityType: "person", entityId: randomUUID() }, "Imported"),
      ),
    )
    expect(new Set(attached.map(({ tagId }) => tagId)).size).toBe(1)
    expect(await tagsNamed("imported")).toBe(1)
    const [links] = await admin`SELECT count(*)::int AS n FROM taggables WHERE workspace_id = ${WS}`
    expect(links?.n).toBe(8)
  })

  test("a tag is found by its exact name, whatever the case", async () => {
    const target = { entityType: "person", entityId: randomUUID() }
    const days = await repo.attachTagByName(db, WS, target, "100 days")
    const percent = await repo.attachTagByName(db, WS, target, "100%")
    expect(percent.tagId).not.toBe(days.tagId)
    expect((await repo.attachTagByName(db, WS, target, "100 DAYS")).tagId).toBe(days.tagId)
    // The same name elsewhere is another tag.
    expect((await repo.attachTagByName(db, OTHER_WS, target, "100%")).tagId).not.toBe(percent.tagId)
  })
})
