import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { cpSync, mkdtempSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import postgres from "postgres"
import { runMigrations } from "../migrate"
import { createScratchDatabase, TEST_DATABASE_URL, type ScratchDatabase } from "./scratch-database"

/** 0460_accounts.sql on a database that is in use: nobody is locked out. */
describe.skipIf(!TEST_DATABASE_URL)("0460_accounts on existing data", () => {
  const all = new URL("../../migrations", import.meta.url).pathname
  let scratch: ScratchDatabase
  let sql: postgres.Sql
  let before: string

  beforeAll(async () => {
    scratch = await createScratchDatabase()
    before = mkdtempSync(join(tmpdir(), "migrations-"))
    for (const file of readdirSync(all)) {
      if (file < "0460") cpSync(join(all, file), join(before, file))
    }
    await runMigrations(scratch.url, { migrationsDir: before, log: () => undefined })
    sql = postgres(scratch.url, { max: 1, onnotice: () => undefined })
  }, 120_000)
  afterAll(async () => {
    await sql.end()
    await scratch.drop()
    rmSync(before, { recursive: true })
  })

  test("people who are here count as confirmed, later ones do not", async () => {
    await sql`INSERT INTO users (email) VALUES ('early@example.com')`
    await sql`
      INSERT INTO sessions (user_id, workspace_id, token_hash, expires_at)
      SELECT users.id, NULL, 'hash', NOW() FROM users`.catch((err: { code?: string }) =>
      expect(err.code).toBe("23502"),
    )
    const { applied } = await runMigrations(scratch.url, { log: () => undefined })
    expect(applied).toContain("0460_accounts.sql")
    await sql`INSERT INTO users (email) VALUES ('late@example.com')`
    const rows = await sql`SELECT email, email_verified_at FROM users ORDER BY email`
    expect(rows.map((row) => [row.email, row.email_verified_at instanceof Date])).toEqual([
      ["early@example.com", true],
      ["late@example.com", false],
    ])
  }, 120_000)
})
