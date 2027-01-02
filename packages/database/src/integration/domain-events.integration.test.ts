import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import postgres from "postgres"
import { closeDb, getDb, type Database } from "../client"
import {
  computeCsHealthFactors,
  CS_HEALTH_LOOKBACK_DAYS,
} from "../repositories/customer-success-repository"
import {
  createOnboardingRepository,
  readStepCompletedAt,
} from "../repositories/onboarding-repository"
import { createMigratedDatabase, TEST_DATABASE_URL, type ScratchDatabase } from "./scratch-database"

/**
 * Two statements whose meaning only Postgres can confirm: who may announce a
 * finished setup step, and how many tickets a customer opened.
 */
describe.skipIf(!TEST_DATABASE_URL)("what events are built on (integration)", () => {
  const WS = randomUUID()
  const OTHER_WS = randomUUID()
  let database: ScratchDatabase
  let admin: postgres.Sql
  let db: Database

  beforeAll(async () => {
    database = await createMigratedDatabase()
    admin = postgres(database.url, { max: 1 })
    db = getDb(database.url)
    await admin`
      INSERT INTO workspaces (id, name, slug)
      VALUES (${WS}, 'A', 'events-a'), (${OTHER_WS}, 'B', 'events-b')`
  })
  afterAll(async () => {
    await closeDb()
    await admin?.end({ timeout: 5 })
    await database?.drop()
  })

  test("a step seen by many requests at once is recorded by exactly one of them", async () => {
    const repo = createOnboardingRepository()
    const started = await Promise.all(
      Array.from({ length: 6 }, () => repo.getOrCreate(db, WS, undefined)),
    )
    expect(started.filter((row) => row.created)).toHaveLength(1)

    const sameMoment = "2026-01-02T00:00:00.000Z"
    const rows = await Promise.all(
      Array.from({ length: 8 }, () => repo.markStepObservedDone(db, WS, "first_deal", sameMoment)),
    )
    expect(rows.filter((row) => row.recorded)).toHaveLength(1)
    for (const row of rows) expect(readStepCompletedAt(row)).toEqual({ first_deal: sameMoment })
  })

  test("steps finished at the same moment are all kept, and one request sees the last one", async () => {
    const repo = createOnboardingRepository()
    const steps = ["workspace_profile", "first_contact", "pipeline_configured", "teammate_invited"]
    const rows = await Promise.all(
      steps.map((step, index) =>
        repo.markStepObservedDone(db, WS, step, `2026-01-0${index + 3}T00:00:00.000Z`),
      ),
    )
    expect(rows.every((row) => row.recorded)).toBe(true)
    const complete = rows.filter((row) => Object.keys(readStepCompletedAt(row)).length === 5)
    expect(complete).toHaveLength(1)
    const stored = await repo.getByWorkspace(db, WS)
    expect(Object.keys(readStepCompletedAt(stored ?? rows[0]!)).sort()).toEqual(
      ["first_deal", ...steps].sort(),
    )
    expect(await repo.getByWorkspace(db, OTHER_WS)).toBeNull()
  })

  test("a customer's ticket count is the tickets its own people opened lately", async () => {
    const [company, otherCompany, foreignCompany] = [randomUUID(), randomUUID(), randomUUID()]
    await admin`
      INSERT INTO companies (id, workspace_id, name)
      VALUES (${company}, ${WS}, 'Acme'), (${otherCompany}, ${WS}, 'Globex'),
             (${foreignCompany}, ${OTHER_WS}, 'Acme')`
    const people = {
      ada: [WS, company, null],
      left: [WS, company, new Date()],
      elsewhere: [WS, otherCompany, null],
      alone: [WS, null, null],
      foreign: [OTHER_WS, foreignCompany, null],
    } as const
    const ids: Record<string, string> = {}
    for (const [name, [workspace, companyId, deletedAt]] of Object.entries(people)) {
      const id = (ids[name] = randomUUID())
      await admin`
        INSERT INTO people (id, workspace_id, first_name, company_id, deleted_at)
        VALUES (${id}, ${workspace}, ${name}, ${companyId}, ${deletedAt})`
    }
    const longAgo = new Date(Date.now() - (CS_HEALTH_LOOKBACK_DAYS + 5) * 86_400_000)
    const now = new Date()
    const open = async (who: string, createdAt: Date, deletedAt: Date | null = null) => {
      const workspace = who === "foreign" ? OTHER_WS : WS
      await admin`
        INSERT INTO tickets (workspace_id, subject, requester_id, created_at, deleted_at)
        VALUES (${workspace}, 'Help', ${ids[who] ?? ""}, ${createdAt}, ${deletedAt})`
    }
    await open("ada", now)
    await open("ada", now)
    await open("left", now)
    await open("ada", longAgo)
    await open("ada", now, now)
    await open("elsewhere", now)
    await open("alone", now)
    await open("foreign", now)

    const ticketsOf = async (workspace: string, id: string) =>
      (await computeCsHealthFactors(db, workspace, id)).factors.find(
        (factor) => factor.key === "ticket_volume",
      )?.rawValue
    expect(await ticketsOf(WS, company)).toBe(3)
    expect(await ticketsOf(WS, otherCompany)).toBe(1)
    expect(await ticketsOf(OTHER_WS, foreignCompany)).toBe(1)
    // The right company asked for from the wrong workspace has nothing.
    expect(await ticketsOf(OTHER_WS, company)).toBe(0)
  })
})
