import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import postgres from "postgres"
import {
  MigrationError,
  readMigrationStatus,
  runMigrations,
  type RunMigrationsOptions,
} from "../migrate"
import { readMigrationFiles } from "../migration-files"
import { createScratchDatabase, TEST_DATABASE_URL, type ScratchDatabase } from "./scratch-database"

const MIGRATE_SCRIPT = join(import.meta.dir, "..", "migrate.ts")

describe.skipIf(!TEST_DATABASE_URL)("migration runner against Postgres", () => {
  let database: ScratchDatabase
  let sql: postgres.Sql
  let dir: string
  let lines: string[]

  beforeEach(async () => {
    database = await createScratchDatabase()
    sql = postgres(database.url, { max: 3, onnotice: () => {} })
    dir = await mkdtemp(join(tmpdir(), "unsealed-crm-migrations-"))
    lines = []
  })
  afterEach(async () => {
    await sql.end({ timeout: 5 })
    await database.drop()
    await rm(dir, { recursive: true, force: true })
  })

  const write = (name: string, content: string) => writeFile(join(dir, name), content)
  const run = (options: RunMigrationsOptions = {}) =>
    runMigrations(database.url, { migrationsDir: dir, log: (line) => lines.push(line), ...options })
  const failure = async (work: Promise<unknown>): Promise<MigrationError> => {
    const outcome = await work.then(
      () => null,
      (err: unknown) => err,
    )
    expect(outcome).toBeInstanceOf(MigrationError)
    return outcome as MigrationError
  }
  /** Rows as plain arrays. */
  const values = async (query: postgres.PendingQuery<postgres.Row[]>) =>
    (await query.values()).map((row) => [...row])
  const recorded = async () =>
    (await sql`SELECT filename FROM schema_migrations ORDER BY filename`).map((row) =>
      String(row.filename),
    )
  const tableExists = async (name: string) =>
    (await sql`SELECT to_regclass(${name}) IS NOT NULL AS found`)[0]?.found === true

  test("applies each file once, in order, with its checksum", async () => {
    await write("0001_a.sql", "CREATE TABLE a (id INT); INSERT INTO a VALUES (1);")
    await write("0002_b.sql", "INSERT INTO a VALUES (2);")
    expect((await run()).applied).toEqual(["0001_a.sql", "0002_b.sql"])
    expect((await run()).applied).toEqual([])
    expect(await values(sql`SELECT id FROM a ORDER BY id`)).toEqual([[1], [2]])
    const files = await readMigrationFiles(dir)
    const rows = await sql`SELECT checksum FROM schema_migrations ORDER BY filename`
    expect(rows.map((row) => String(row.checksum))).toEqual(files.map((file) => file.checksum))
  })

  test("two runs at the same moment: one applies, the other waits and finds nothing", async () => {
    await write("0001_slow.sql", "CREATE TABLE a (id INT); SELECT pg_sleep(0.8);")
    await write("0002_b.sql", "INSERT INTO a VALUES (1);")
    const results = await Promise.all([run(), run()])
    expect(results.map((result) => result.applied.length).sort()).toEqual([0, 2])
    expect(await values(sql`SELECT count(*)::int AS n FROM a`)).toEqual([[1]])
    expect(lines.some((line) => line.startsWith("Another migration run is in progress"))).toBe(true)
  })

  test("the real migrations, started by two processes at the same moment", async () => {
    const start = () =>
      Bun.spawn(["bun", "run", MIGRATE_SCRIPT], {
        env: { ...process.env, DATABASE_URL: database.url },
        stdout: "pipe",
        stderr: "pipe",
      })
    const runs = [start(), start()]
    const output = await Promise.all(runs.map((proc) => new Response(proc.stdout).text()))
    expect(await Promise.all(runs.map((proc) => proc.exited))).toEqual([0, 0])
    const files = await readMigrationFiles(join(import.meta.dir, "..", "..", "migrations"))
    expect(await recorded()).toEqual(files.map((file) => file.filename))
    const appliedBy = output.map((text) => text.split("Applying migration:").length - 1)
    expect(appliedBy.sort((a, b) => a - b)).toEqual([0, files.length])
  }, 60_000)

  test("an edited file stops the run before anything new is applied", async () => {
    await write("0001_a.sql", "CREATE TABLE a (id INT);")
    await run()
    await write("0001_a.sql", "CREATE TABLE a (id BIGINT);")
    await write("0002_b.sql", "CREATE TABLE b (id INT);")
    const error = await failure(run())
    expect(error.code).toBe("MIGRATION_EDITED")
    expect(error.message).toContain("0001_a.sql")
    expect(await tableExists("b")).toBe(false)
    expect((await failure(run({ dryRun: true }))).code).toBe("MIGRATION_EDITED")
    const status = await readMigrationStatus(database.url, { migrationsDir: dir })
    expect(status.map((row) => row.state)).toEqual(["edited", "pending"])
  })

  test("a schema_migrations table from before checksums is upgraded in place", async () => {
    await sql`CREATE TABLE schema_migrations (filename TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`
    await sql`INSERT INTO schema_migrations (filename) VALUES ('0001_a.sql')`
    await write("0001_a.sql", "CREATE TABLE must_not_run_again (id INT);")
    await write("0002_b.sql", "CREATE TABLE b (id INT);")
    const result = await run()
    expect(result.checksumsRecorded).toEqual(["0001_a.sql"])
    expect(result.applied).toEqual(["0002_b.sql"])
    expect(await tableExists("must_not_run_again")).toBe(false)
    // From now on the old file is protected like any other.
    await write("0001_a.sql", "CREATE TABLE edited (id INT);")
    expect((await failure(run())).code).toBe("MIGRATION_EDITED")
  })

  test("a failing file leaves nothing behind and the next run picks up there", async () => {
    await write("0001_a.sql", "CREATE TABLE a (id INT);")
    await write("0002_b.sql", "CREATE TABLE b (id INT); SELECT 1/0;")
    await write("0003_c.sql", "CREATE TABLE c (id INT);")
    const error = await failure(run())
    expect(error.code).toBe("MIGRATION_FAILED")
    expect(error.message).toContain("0002_b.sql")
    expect(error.message).toContain("division by zero")
    expect(await recorded()).toEqual(["0001_a.sql"])
    expect(await tableExists("b")).toBe(false)
    await write("0002_b.sql", "CREATE TABLE b (id INT);")
    expect((await run()).applied).toEqual(["0002_b.sql", "0003_c.sql"])
  })

  test("a blocked ALTER gives up quickly instead of queueing the site behind it", async () => {
    await write("0001_a.sql", "CREATE TABLE a (id INT);")
    await run()
    await write("0002_b.sql", "ALTER TABLE a ADD COLUMN extra INT;")
    const reader = await sql.reserve()
    await reader`BEGIN`
    await reader`SELECT * FROM a`
    const startedAt = Date.now()
    const error = await failure(run({ lockTimeoutMs: 200, lockRetries: 1 }))
    expect(error.message).toContain("kept a table locked through 2 attempts")
    expect(Date.now() - startedAt).toBeLessThan(5000)
    expect(await recorded()).toEqual(["0001_a.sql"])

    // Same situation, but the reader finishes while the runner is retrying.
    const retried = run({ lockTimeoutMs: 200, lockRetries: 5 })
    await sleep(600)
    await reader`COMMIT`
    reader.release()
    expect((await retried).applied).toEqual(["0002_b.sql"])
  })

  test("a migration is not cut off by the statement timeout of its role or URL", async () => {
    await write("0001_slow.sql", "SELECT pg_sleep(0.5);")
    const url = new URL(database.url)
    url.searchParams.set("statement_timeout", "100")
    const result = await runMigrations(url.toString(), { migrationsDir: dir, log: () => {} })
    expect(result.applied).toEqual(["0001_slow.sql"])
  })

  test("a no-transaction file rebuilds the unusable index an interrupted run left", async () => {
    await write("0001_a.sql", "CREATE TABLE a (id INT); INSERT INTO a VALUES (7), (7);")
    await write(
      "0002_index.sql",
      [
        "-- migrate:no-transaction",
        "ALTER TABLE a ADD COLUMN IF NOT EXISTS extra INT;",
        "CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS a_id_uidx ON a (id);",
      ].join("\n"),
    )
    const error = await failure(run())
    expect(error.message).toContain("0002_index.sql, line 3")
    const validity = () =>
      values(sql`SELECT indisvalid FROM pg_index WHERE indexrelid = to_regclass('a_id_uidx')`)
    expect(await validity()).toEqual([[false]])
    expect(await recorded()).toEqual(["0001_a.sql"])

    await sql`DELETE FROM a WHERE ctid = (SELECT min(ctid) FROM a)`
    expect((await run()).applied).toEqual(["0002_index.sql"])
    expect(await validity()).toEqual([[true]])
  })

  test("two runs at once with concurrent index builds do not block each other", async () => {
    await write("0001_a.sql", "CREATE TABLE a AS SELECT g AS id FROM generate_series(1, 200000) g;")
    await write(
      "0002_index.sql",
      "-- migrate:no-transaction\n" +
        Array.from(
          { length: 6 },
          (_, i) => `CREATE INDEX CONCURRENTLY IF NOT EXISTS a_${i}_idx ON a ((id % ${i + 2}));`,
        ).join("\n"),
    )
    const results = await Promise.all([run(), run(), run()])
    expect(results.map((result) => result.applied.length).sort()).toEqual([0, 0, 2])
  }, 30_000)

  test("stops when it no longer holds the runner lock", async () => {
    // Stands in for a lost connection: the driver reconnects silently, and
    // the new session does not hold the lock either.
    await write("0001_a.sql", "SELECT pg_advisory_unlock_all();")
    await write("0002_b.sql", "CREATE TABLE b (id INT);")
    expect((await failure(run())).code).toBe("RUNNER_LOCK_LOST")
    expect(await tableExists("b")).toBe(false)
  })

  test("a lost connection fails the run, and the next one continues", async () => {
    await write("0001_a.sql", "CREATE TABLE a (id INT); SELECT pg_sleep(30);")
    const interrupted = failure(run())
    await sleep(500)
    await sql`
      SELECT pg_terminate_backend(pid) FROM pg_stat_activity
      WHERE application_name = 'unsealed-crm-migrate' AND datname = current_database()`
    expect((await interrupted).code).toBe("MIGRATION_FAILED")
    expect(await recorded()).toEqual([])
    await write("0001_a.sql", "CREATE TABLE a (id INT);")
    expect((await run()).applied).toEqual(["0001_a.sql"])
  })

  test("--dry-run and --status change nothing", async () => {
    await write("0001_a.sql", "CREATE TABLE a (id INT);")
    expect((await run({ dryRun: true })).pending).toEqual(["0001_a.sql"])
    expect(await readMigrationStatus(database.url, { migrationsDir: dir })).toEqual([
      { filename: "0001_a.sql", state: "pending", appliedAt: null },
    ])
    expect(await tableExists("schema_migrations")).toBe(false)
  })

  test("an older release accepts a database a newer one migrated", async () => {
    await write("0001_a.sql", "CREATE TABLE a (id INT);")
    await write("0002_b.sql", "CREATE TABLE b (id INT);")
    await run()
    await rm(join(dir, "0002_b.sql"))
    const result = await run()
    expect(result.unknown).toEqual(["0002_b.sql"])
    expect(lines.at(-1)).toBe("Migrations up to date.")
  })

  test("a wrong password fails at once and is not printed", async () => {
    const url = new URL(database.url)
    url.password = "hunter2"
    const startedAt = Date.now()
    const error = await failure(
      runMigrations(url.toString(), { migrationsDir: dir, log: () => {} }),
    )
    expect(error.code).toBe("DATABASE_UNAVAILABLE")
    expect(error.message).not.toContain("hunter2")
    expect(Date.now() - startedAt).toBeLessThan(3000)
  })
})

describe.skipIf(!TEST_DATABASE_URL)("migration runner while the database is starting", () => {
  let database: ScratchDatabase
  let dir: string
  beforeAll(async () => {
    database = await createScratchDatabase()
    dir = await mkdtemp(join(tmpdir(), "unsealed-crm-migrations-"))
    await writeFile(join(dir, "0001_a.sql"), "CREATE TABLE a (id INT);")
  })
  afterAll(async () => {
    await database.drop()
    await rm(dir, { recursive: true, force: true })
  })

  /** Forwards to the real server, so the tests decide when it is reachable. */
  function startProxy(port: number, mode: "forward" | "hang up") {
    const target = new URL(database.url)
    type Peer = { upstream: Promise<Bun.Socket> | null }
    return Bun.listen<Peer>({
      hostname: "127.0.0.1",
      port,
      socket: {
        open(client) {
          if (mode === "hang up") {
            client.end()
            return
          }
          client.data = {
            upstream: Bun.connect({
              hostname: target.hostname,
              port: Number(target.port || 5432),
              socket: {
                data: (_upstream, chunk) => void client.write(chunk),
                close: () => void client.end(),
              },
            }),
          }
        },
        data: (client, chunk) =>
          void client.data.upstream?.then((upstream) => upstream.write(chunk)),
        close: (client) => void client.data?.upstream?.then((upstream) => upstream.end()),
      },
    })
  }

  test("waits for a server that is not listening yet, or hangs up at first", async () => {
    const listener = startProxy(0, "hang up")
    const port = listener.port
    const url = new URL(database.url)
    url.hostname = "127.0.0.1"
    url.port = String(port)
    const lines: string[] = []
    const result = runMigrations(url.toString(), {
      migrationsDir: dir,
      startupWaitMs: 20_000,
      log: (line) => lines.push(line),
    })
    await sleep(1000)
    listener.stop(true) // now refused
    await sleep(1000)
    const up = startProxy(port, "forward")
    try {
      expect((await result).applied).toEqual(["0001_a.sql"])
      expect(lines[0]).toBe("Waiting for the database to accept connections.")
    } finally {
      up.stop(true)
    }
  }, 30_000)
})
