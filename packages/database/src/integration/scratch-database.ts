import { randomBytes } from "node:crypto"
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import postgres from "postgres"
import { MIGRATIONS_DIR, runMigrations } from "../migrate"

/**
 * Throw-away databases for the integration tests.
 *
 * `TEST_DATABASE_URL` tells the tests which SERVER to use. The database it
 * names is only connected to in order to create others: every suite gets its
 * own `unsealed_crm_it_<random>` database and drops it afterwards, so the
 * tests cannot damage existing data. The role needs the CREATEDB right,
 * which the role of the compose files and of CI has.
 *
 * Without the variable the integration suites skip themselves and `bun test`
 * needs no live service.
 */
export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL

export type ScratchDatabase = { url: string; drop(): Promise<void> }

export async function createScratchDatabase(): Promise<ScratchDatabase> {
  if (!TEST_DATABASE_URL) throw new Error("TEST_DATABASE_URL is not set")
  const name = `unsealed_crm_it_${randomBytes(6).toString("hex")}`
  await asAdmin((sql) => sql`CREATE DATABASE ${sql(name)}`)
  const url = new URL(TEST_DATABASE_URL)
  url.pathname = `/${name}`
  return {
    url: url.toString(),
    drop: () => asAdmin((sql) => sql`DROP DATABASE IF EXISTS ${sql(name)} WITH (FORCE)`),
  }
}

/** A scratch database with every migration applied. */
export async function createMigratedDatabase(): Promise<ScratchDatabase> {
  const database = await createScratchDatabase()
  await runMigrations(database.url, { log: () => {} })
  return database
}

/**
 * A scratch database as it was before one migration (`"0550"`). Put old data
 * in, call `runMigrations(database.url)` and see what became of it.
 */
export async function createDatabaseBefore(version: string): Promise<ScratchDatabase> {
  const database = await createScratchDatabase()
  const older = mkdtempSync(join(tmpdir(), "unsealed-crm-older-migrations-"))
  try {
    for (const file of readdirSync(MIGRATIONS_DIR)) {
      if (file.endsWith(".sql") && file < version) {
        copyFileSync(join(MIGRATIONS_DIR, file), join(older, file))
      }
    }
    await runMigrations(database.url, { migrationsDir: older, log: () => {} })
    return database
  } catch (err) {
    await database.drop()
    throw err
  } finally {
    rmSync(older, { recursive: true, force: true })
  }
}

async function asAdmin(work: (sql: postgres.Sql) => Promise<unknown>): Promise<void> {
  const sql = postgres(TEST_DATABASE_URL ?? "", { max: 1, onnotice: () => {} })
  try {
    await work(sql)
  } finally {
    await sql.end({ timeout: 5 })
  }
}
