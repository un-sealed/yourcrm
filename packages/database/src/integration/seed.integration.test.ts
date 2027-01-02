import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { join } from "node:path"
import postgres from "postgres"
import { z } from "zod"
import { createMigratedDatabase, TEST_DATABASE_URL, type ScratchDatabase } from "./scratch-database"

/** The seeds the way a person or CI starts them: as a process, on a migrated database. */
describe.skipIf(!TEST_DATABASE_URL)("seeds (integration)", () => {
  const SEEDS = ["seed.ts", "seed-demo.ts"] as const
  let database: ScratchDatabase
  let sql: postgres.Sql

  beforeAll(async () => {
    database = await createMigratedDatabase()
    sql = postgres(database.url, { max: 1, onnotice: () => {} })
  }, 60_000)

  afterAll(async () => {
    await sql?.end({ timeout: 5 })
    await database?.drop()
  })

  function run(seed: (typeof SEEDS)[number], env: Record<string, string> = {}) {
    const inherited = { ...process.env }
    for (const name of ["NODE_ENV", "SEED_RESET", "SEED_ALLOW_PRODUCTION"]) delete inherited[name]
    const child = Bun.spawnSync([process.execPath, "run", join(import.meta.dir, "..", seed)], {
      env: { ...inherited, DATABASE_URL: database.url, ...env },
    })
    return { exitCode: child.exitCode, output: `${child.stdout}${child.stderr}` }
  }

  /** Rows per table, without the empty ones. */
  async function rowCounts(): Promise<Record<string, number>> {
    const tables = await sql<{ name: string }[]>`
      SELECT tablename AS name FROM pg_tables
      WHERE schemaname = 'public' AND tablename <> 'schema_migrations' ORDER BY 1`
    const counts: Record<string, number> = {}
    for (const { name } of tables) {
      const [row] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM ${sql(name)}`
      if (row && row.n > 0) counts[name] = row.n
    }
    return counts
  }

  test("refuse to touch a production database", async () => {
    for (const seed of SEEDS) {
      const { exitCode, output } = run(seed, { NODE_ENV: "production" })
      expect(exitCode).toBe(1)
      expect(output).toContain("NODE_ENV is production")
      // The reason, not a stack trace.
      expect(output.trim().split("\n")).toHaveLength(1)
    }
    expect(await rowCounts()).toEqual({})
  }, 30_000)

  test("fill an empty database, and change nothing when they run again", async () => {
    for (const seed of SEEDS) expect(run(seed)).toMatchObject({ exitCode: 0 })
    const first = await rowCounts()
    expect(first).toMatchObject({ workspaces: 1, users: 2, memberships: 2, credentials: 2 })
    expect(first.deals ?? 0).toBeGreaterThan(50)

    for (const seed of SEEDS) expect(run(seed)).toMatchObject({ exitCode: 0 })
    expect(await rowCounts()).toEqual(first)
  }, 60_000)

  test("store only valid RFC 4122 uuids, which is what the API accepts", async () => {
    const columns = await sql<{ table: string; column: string }[]>`
      SELECT table_name AS table, column_name AS column FROM information_schema.columns
      WHERE table_schema = 'public' AND data_type = 'uuid' ORDER BY 1, 2`
    const invalid: string[] = []
    let checked = 0
    for (const { table, column } of columns) {
      const rows = await sql<{ id: string }[]>`
        SELECT DISTINCT ${sql(column)}::text AS id FROM ${sql(table)}
        WHERE ${sql(column)} IS NOT NULL`
      checked += rows.length
      for (const { id } of rows) {
        if (!z.uuid().safeParse(id).success) invalid.push(`${table}.${column} ${id}`)
      }
    }
    expect(invalid).toEqual([])
    expect(checked).toBeGreaterThan(1000)
  }, 30_000)

  test("SEED_RESET=1 starts over", async () => {
    const before = await rowCounts()
    for (const seed of [...SEEDS].reverse()) {
      expect(run(seed, { SEED_RESET: "1" })).toMatchObject({ exitCode: 0 })
    }
    expect(run("seed-demo.ts")).toMatchObject({ exitCode: 0 })
    expect(await rowCounts()).toEqual(before)
  }, 60_000)

  test("refuse a database on another computer before they connect to it", async () => {
    // The name does not exist, so a seed that tried to connect would fail with another message.
    const DATABASE_URL = "postgres://crm:s3cret@db.invalid:5432/crm"
    for (const seed of SEEDS) {
      const { exitCode, output } = run(seed, { DATABASE_URL })
      expect(exitCode).toBe(1)
      expect(output).toContain("another computer (db.invalid:5432)")
      expect(output).not.toContain("s3cret")
    }
  })

  test("run in production when told to", () => {
    const env = { NODE_ENV: "production", SEED_ALLOW_PRODUCTION: "1" }
    for (const seed of SEEDS) expect(run(seed, env)).toMatchObject({ exitCode: 0 })
  }, 30_000)
})
