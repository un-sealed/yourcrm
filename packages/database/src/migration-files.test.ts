import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import {
  concurrentIndexName,
  migrationChecksum,
  planMigrations,
  readMigrationFiles,
  splitSqlStatements,
  toMigrationFile,
  type AppliedMigration,
} from "./migration-files"

const MIGRATIONS_DIR = join(import.meta.dir, "..", "migrations")
const texts = (source: string) => splitSqlStatements(source).map((statement) => statement.text)

describe("database/migration-files: splitting", () => {
  test("splits on semicolons and reports the line each statement starts on", () => {
    const source = "-- header\nSELECT 1;\n\n-- why\nSELECT\n  2;\nSELECT 3"
    expect(splitSqlStatements(source)).toEqual([
      { text: "SELECT 1", line: 2 },
      { text: "SELECT\n  2", line: 5 },
      { text: "SELECT 3", line: 7 },
    ])
  })

  test("ignores semicolons in strings, names, comments and dollar-quoted bodies", () => {
    expect(texts("SELECT 'a;b', 'it''s; fine'; SELECT 2")).toHaveLength(2)
    expect(texts("SELECT E'quote \\' ; still'; SELECT 2")).toHaveLength(2)
    // A plain string has no backslash escapes: this one ends at the quote.
    expect(texts("SELECT 'C:\\'; SELECT 2")).toHaveLength(2)
    expect(texts('SELECT 1 AS "odd;name"; SELECT 2')).toHaveLength(2)
    expect(texts("SELECT 1 /* a; /* nested; */ b; */ ; SELECT 2")).toHaveLength(2)
    expect(texts("SELECT 1 -- not; here\n; SELECT 2")).toHaveLength(2)
    expect(texts("DO $$ BEGIN PERFORM 1; END $$; SELECT 2")).toHaveLength(2)
    expect(texts("DO $body$ SELECT '$$;'; $body$; SELECT 2")).toHaveLength(2)
  })

  test("a parameter marker is not a dollar quote", () => {
    expect(texts("PREPARE p AS SELECT $1; EXECUTE p(2)")).toEqual([
      "PREPARE p AS SELECT $1",
      "EXECUTE p(2)",
    ])
  })

  test("comments and blank statements produce nothing", () => {
    expect(texts("-- only a comment\n/* and another */\n;;\n")).toEqual([])
  })

  test("recognises the index a concurrent build creates", () => {
    expect(
      concurrentIndexName("CREATE INDEX CONCURRENTLY IF NOT EXISTS people_x_idx ON people (x)"),
    ).toBe("people_x_idx")
    expect(
      concurrentIndexName('create unique index concurrently if not exists "Odd" on people (x)'),
    ).toBe("Odd")
    expect(concurrentIndexName("CREATE INDEX IF NOT EXISTS people_x_idx ON people (x)")).toBeNull()
  })
})

describe("database/migration-files: planning", () => {
  const first = toMigrationFile("0001_first.sql", "SELECT 1;")
  const second = toMigrationFile("0002_second.sql", "SELECT 2;")
  const row = (filename: string, checksum: string | null): AppliedMigration => ({
    filename,
    checksum,
    appliedAt: null,
  })

  test("an empty database gets everything, in filename order", () => {
    const plan = planMigrations([first, second], [])
    expect(plan.pending.map((file) => file.filename)).toEqual(["0001_first.sql", "0002_second.sql"])
  })

  test("an unchanged applied file needs nothing", () => {
    expect(planMigrations([first], [row(first.filename, first.checksum)])).toEqual({
      pending: [],
      unverified: [],
      edited: [],
      unknown: [],
    })
  })

  test("an applied file without a checksum is recorded, not rejected", () => {
    const plan = planMigrations([first], [row(first.filename, null)])
    expect(plan.unverified).toEqual([first])
    expect(plan.edited).toEqual([])
  })

  test("an applied file that changed is reported", () => {
    const plan = planMigrations([first], [row(first.filename, migrationChecksum("SELECT 99;"))])
    expect(plan.edited).toEqual([first])
  })

  test("a migration from a newer release is reported, not rejected", () => {
    const plan = planMigrations(
      [first],
      [row(first.filename, first.checksum), row("0009_x.sql", "a")],
    )
    expect(plan.unknown).toEqual(["0009_x.sql"])
    expect(plan.pending).toEqual([])
  })

  test("line endings do not change a checksum, content does", () => {
    expect(migrationChecksum("SELECT 1;\r\nSELECT 2;\r\n")).toBe(
      migrationChecksum("SELECT 1;\nSELECT 2;\n"),
    )
    expect(migrationChecksum("\uFEFFSELECT 1;")).toBe(migrationChecksum("SELECT 1;"))
    expect(migrationChecksum("SELECT 1;")).not.toBe(migrationChecksum("SELECT 1; "))
  })

  test("only the exact directive takes a file out of its transaction", () => {
    expect(
      toMigrationFile("a.sql", "-- a\n-- migrate:no-transaction\nSELECT 1;").transactional,
    ).toBe(false)
    expect(toMigrationFile("a.sql", "-- see migrate:no-transaction\nSELECT 1;").transactional).toBe(
      true,
    )
  })
})

describe("database/migrations folder", () => {
  test("every file has its own numeric slot", async () => {
    const files = await readMigrationFiles(MIGRATIONS_DIR)
    const slots = files.map((file) => /^(\d{4})[_-][a-z0-9_-]+\.sql$/.exec(file.filename)?.[1])
    expect(slots).not.toContain(undefined)
    expect(new Set(slots).size).toBe(files.length)
  })

  test("CONCURRENTLY only appears in files that run outside a transaction", async () => {
    for (const file of await readMigrationFiles(MIGRATIONS_DIR)) {
      const statements = splitSqlStatements(file.content).map((statement) => statement.text)
      const concurrent = statements.filter((text) =>
        /^(CREATE|DROP)\b.*\bCONCURRENTLY\b/i.test(text),
      )
      if (concurrent.length === 0) continue
      expect(file.transactional, `${file.filename} needs -- migrate:no-transaction`).toBe(false)
      for (const text of concurrent.filter((text) => /^CREATE/i.test(text))) {
        // Without IF NOT EXISTS a second attempt fails on the first index
        // the interrupted one had already built.
        expect(concurrentIndexName(text), text.slice(0, 80)).not.toBeNull()
      }
    }
  })
})
