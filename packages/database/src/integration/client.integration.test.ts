import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test"
import { sql } from "drizzle-orm"
import postgres from "postgres"
import { __resetEnvCache } from "@unsealed-crm/config"
import { closeDb, getDb } from "../client"
import { databaseErrorCode, PG_ERROR } from "../postgres-errors"
import { createScratchDatabase, TEST_DATABASE_URL, type ScratchDatabase } from "./scratch-database"

describe.skipIf(!TEST_DATABASE_URL)("connection pool against Postgres", () => {
  const overrides = {
    DATABASE_POOL_MAX: "2",
    DATABASE_STATEMENT_TIMEOUT_MS: "700",
    PGAPPNAME: "unsealed-crm-pool-test",
  }
  const before: Record<string, string | undefined> = {}
  let database: ScratchDatabase
  let admin: postgres.Sql

  beforeAll(async () => {
    for (const [key, value] of Object.entries(overrides)) {
      before[key] = process.env[key]
      process.env[key] = value
    }
    __resetEnvCache()
    database = await createScratchDatabase()
    admin = postgres(database.url, { max: 1, connection: { application_name: "admin" } })
  })
  afterEach(() => closeDb())
  afterAll(async () => {
    await admin.end({ timeout: 5 })
    await database.drop()
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
    __resetEnvCache()
  })

  const openConnections = async () => {
    const [row] = await admin`
      SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE application_name = ${overrides.PGAPPNAME} AND datname = current_database()`
    return Number(row?.n)
  }

  test("never opens more connections than DATABASE_POOL_MAX", async () => {
    const db = getDb(database.url)
    // A drizzle query starts when it is awaited, which Promise.all does here.
    const queries = Promise.all(
      Array.from({ length: 8 }, () => db.execute(sql`SELECT pg_sleep(${0.1})`)),
    )
    await Bun.sleep(150)
    expect(await openConnections()).toBe(2)
    await queries
  })

  test("cancels a statement that runs past the limit, and stays usable", async () => {
    const db = getDb(database.url)
    const outcome = await db.execute(sql`SELECT pg_sleep(${3})`).then(
      () => null,
      (err: unknown) => databaseErrorCode(err),
    )
    expect(outcome).toBe(PG_ERROR.queryCanceled)
    expect(await db.execute(sql`SELECT 1 AS one`)).toHaveLength(1)
  })

  test("closeDb finishes running and queued queries and leaves no connection open", async () => {
    const db = getDb(database.url)
    await db.execute(sql`SELECT 1`)
    let settled = 0
    const work = [
      ...Array.from({ length: 7 }, () => db.execute(sql`SELECT pg_sleep(${0.1})`)),
      db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_sleep(${0.1})`)
        await tx.execute(sql`SELECT pg_sleep(${0.1})`)
      }),
    ].map((query) => query.then(() => (settled += 1)))
    await Bun.sleep(20)
    await closeDb()
    expect(settled).toBe(8)
    await Promise.all(work)
    await Bun.sleep(100)
    expect(await openConnections()).toBe(0)
  })

  test("closeDb gives up after its timeout instead of hanging the shutdown", async () => {
    const db = getDb(database.url)
    const outcome = db.execute(sql`SELECT pg_sleep(${0.6})`).then(
      () => "finished",
      () => "cut off",
    )
    const queued = Promise.all([1, 2, 3].map(() => db.execute(sql`SELECT pg_sleep(${0.6})`))).then(
      () => "finished",
      () => "cut off",
    )
    await Bun.sleep(20)
    const startedAt = Date.now()
    await closeDb({ timeoutSeconds: 0.1 })
    expect(Date.now() - startedAt).toBeLessThan(500)
    expect(await outcome).toBe("cut off")
    expect(await queued).toBe("cut off")
  })

  test("after closing, getDb opens a new pool", async () => {
    const first = getDb(database.url)
    await first.execute(sql`SELECT 1`)
    await Promise.all([closeDb(), closeDb()])
    const second = getDb(database.url)
    expect(second).not.toBe(first)
    expect(await second.execute(sql`SELECT 1 AS one`)).toHaveLength(1)
  })
})
