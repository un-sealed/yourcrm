/**
 * Migration runner: applies every `migrations/*.sql` file in filename order
 * and records each one in `schema_migrations`, so a re-run does nothing.
 *
 * Production deploys run this before the new code starts, possibly from two
 * machines at once and while the site is serving traffic. Hence:
 *
 *  - ONE RUNNER AT A TIME. A Postgres advisory lock covers the whole run. A
 *    second runner waits for it, then finds nothing left to do.
 *  - A FILE RUNS ONCE, UNCHANGED. Its checksum is stored when it is applied;
 *    a file edited afterwards stops the run, because databases that already
 *    have it would silently keep the old version.
 *  - A BUSY TABLE DOES NOT FREEZE THE SITE. While an ALTER waits for its
 *    lock, every later query on that table waits behind it. `lock_timeout`
 *    makes it give up after a few seconds; the runner pauses, lets the
 *    traffic through and tries again a few times.
 *  - ALL OR NOTHING PER FILE. Each file runs in one transaction. A file with
 *    a `-- migrate:no-transaction` line runs statement by statement instead,
 *    for what Postgres refuses inside a transaction (`CREATE INDEX
 *    CONCURRENTLY`). Every statement in such a file must be safe to run
 *    twice: after a failure the next run starts it again from the top.
 *
 * Usage: `bun run db:migrate`, `bun run db:migrate --status`,
 * `bun run db:migrate --dry-run`. Exit code 0 means the database is as
 * described; anything else means it needs attention. Other tools call
 * `runMigrations()` / `readMigrationStatus()`.
 *
 * Needs a direct connection (or a session-mode pooler): an advisory lock
 * does not survive a transaction-mode pooler such as PgBouncer's default.
 */
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import postgres from "postgres"
import {
  concurrentIndexName,
  planMigrations,
  readMigrationFiles,
  splitSqlStatements,
  type AppliedMigration,
  type MigrationFile,
} from "./migration-files"
import { databaseErrorCode, isDatabaseUnavailable, PG_ERROR } from "./postgres-errors"

export const MIGRATIONS_DIR = join(import.meta.dir, "..", "migrations")

/** Advisory lock key, unique within a database: "UNSE", 1. */
const LOCK_CLASS = 0x554e5345
const LOCK_OBJECT = 1

/** Pause between two attempts to take the runner lock or to connect. */
const POLL_MS = 500

/**
 * How long `CONCURRENTLY` and `VALIDATE CONSTRAINT` may wait for older
 * transactions to finish. They block neither reads nor writes while they
 * wait, so there is no reason to give up as early as for an ALTER.
 */
const CONCURRENT_LOCK_TIMEOUT_MS = 10 * 60_000

export type RunMigrationsOptions = {
  /** Folder with the `.sql` files. Default: this package's `migrations/`. */
  migrationsDir?: string
  /** Report what would be applied and change nothing. Default false. */
  dryRun?: boolean
  /** How long one statement may wait for a table lock. Default 3000. */
  lockTimeoutMs?: number
  /** Extra attempts after such a wait ran out. Default 5. */
  lockRetries?: number
  /** How long to wait for another runner to finish. Default 15 minutes. */
  runnerWaitMs?: number
  /** How long to wait for the server to accept connections. Default 60 s. */
  startupWaitMs?: number
  /** Receives one line of progress at a time. Default `console.log`. */
  log?: (line: string) => void
}

export type RunMigrationsResult = {
  /** Files this call applied, in order. Empty when up to date. */
  applied: string[]
  /** Files left to apply. Only a dry run leaves any. */
  pending: string[]
  /** Applied before checksums existed; this call stored their checksum. */
  checksumsRecorded: string[]
  /** In the database but not in this release: an older release is running. */
  unknown: string[]
}

export type MigrationState = "applied" | "pending" | "edited" | "unknown"

export type MigrationStatus = {
  filename: string
  /**
   * `edited`: applied, but the file changed since. `unknown`: applied, but
   * this release does not have the file.
   */
  state: MigrationState
  appliedAt: Date | null
}

export type MigrationErrorCode =
  | "INVALID_DATABASE_URL"
  | "DATABASE_UNAVAILABLE"
  | "RUNNER_BUSY"
  | "RUNNER_LOCK_LOST"
  | "MIGRATION_EDITED"
  | "MIGRATION_FAILED"

export class MigrationError extends Error {
  constructor(
    readonly code: MigrationErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options)
    this.name = "MigrationError"
  }
}

/* -------------------------------- running -------------------------------- */

/**
 * Bring the database at `url` up to date. Safe to call from several
 * processes at once. Rejects with a `MigrationError` when it could not:
 * whatever was applied before the failing file stays applied and recorded.
 */
export async function runMigrations(
  url: string,
  options: RunMigrationsOptions = {},
): Promise<RunMigrationsResult> {
  const log = options.log ?? console.log
  const files = await readMigrationFiles(options.migrationsDir ?? MIGRATIONS_DIR)
  const sql = await connect(url, options)
  try {
    if (options.dryRun) return await describePending(sql, files, log)

    // Held until the connection closes below.
    await takeRunnerLock(sql, options.runnerWaitMs ?? 15 * 60_000, log)
    await ensureMigrationsTable(sql)
    // Read after the lock is ours: another runner may just have finished.
    const plan = planMigrations(files, await readApplied(sql))
    assertNothingEdited(plan.edited)
    warnUnknown(plan.unknown, log)
    for (const file of plan.unverified) {
      await sql`
        UPDATE schema_migrations SET checksum = ${file.checksum}
        WHERE filename = ${file.filename} AND checksum IS NULL`
    }
    for (const file of plan.pending) {
      log(`Applying migration: ${file.filename}`)
      const startedAt = performance.now()
      await applyFile(sql, file, options, log)
      log(`  done in ${((performance.now() - startedAt) / 1000).toFixed(1)} s`)
    }
    log(
      plan.pending.length === 0
        ? "Migrations up to date."
        : `Applied ${plan.pending.length} migration(s).`,
    )
    return {
      applied: plan.pending.map((file) => file.filename),
      pending: [],
      checksumsRecorded: plan.unverified.map((file) => file.filename),
      unknown: plan.unknown,
    }
  } finally {
    await sql.end({ timeout: 5 })
  }
}

async function describePending(
  sql: postgres.Sql,
  files: MigrationFile[],
  log: (line: string) => void,
): Promise<RunMigrationsResult> {
  const plan = planMigrations(files, await readApplied(sql))
  assertNothingEdited(plan.edited)
  warnUnknown(plan.unknown, log)
  for (const file of plan.pending) log(`Would apply: ${file.filename}`)
  log(
    plan.pending.length === 0
      ? "Migrations up to date."
      : `${plan.pending.length} migration(s) to apply. Nothing was changed.`,
  )
  return {
    applied: [],
    pending: plan.pending.map((file) => file.filename),
    checksumsRecorded: [],
    unknown: plan.unknown,
  }
}

async function applyFile(
  sql: postgres.Sql,
  file: MigrationFile,
  options: RunMigrationsOptions,
  log: (line: string) => void,
): Promise<void> {
  const lockTimeoutMs = options.lockTimeoutMs ?? 3000
  const attempt = (where: string, run: () => Promise<unknown>) =>
    withLockRetries(file.filename, where, options.lockRetries ?? 5, lockTimeoutMs, log, run)

  if (file.transactional) {
    await setLockTimeout(sql, lockTimeoutMs)
    await attempt("", () => applyInTransaction(sql, file))
    return
  }

  for (const statement of splitSqlStatements(file.content)) {
    await attempt(`, line ${statement.line}`, async () => {
      await assertRunnerLockHeld(sql)
      const indexName = concurrentIndexName(statement.text)
      if (indexName !== null) await dropUnfinishedIndex(sql, indexName, log)
      await setLockTimeout(
        sql,
        /\bCONCURRENTLY\b|\bVALIDATE\s+CONSTRAINT\b/i.test(statement.text)
          ? CONCURRENT_LOCK_TIMEOUT_MS
          : lockTimeoutMs,
      )
      await sql.unsafe(statement.text)
    })
  }
  await attempt("", () => sql.unsafe(`${REQUIRE_RUNNER_LOCK}\n${recordAppliedSql(file)}`))
}

/**
 * The lock check, the file and its `schema_migrations` row are one message
 * to the server, so no lost connection can come between them and record a
 * file whose changes were rolled back. (Not `sql.begin()`: when the
 * connection drops during a transaction the driver writes the rollback to
 * the closed socket and throws where no caller can catch it.)
 */
async function applyInTransaction(sql: postgres.Sql, file: MigrationFile): Promise<void> {
  try {
    await sql.unsafe(
      ["BEGIN;", REQUIRE_RUNNER_LOCK, file.content, ";", recordAppliedSql(file), "COMMIT;"].join(
        "\n",
      ),
    )
  } catch (err) {
    await sql`ROLLBACK`.catch(() => {})
    throw err
  }
}

/**
 * Run `work`, and run it again when it lost out to other traffic (lock
 * timeout or deadlock). Both roll back completely, so nothing is half done.
 */
async function withLockRetries(
  filename: string,
  where: string,
  retries: number,
  lockTimeoutMs: number,
  log: (line: string) => void,
  work: () => Promise<unknown>,
): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await work()
      return
    } catch (err) {
      const code = databaseErrorCode(err)
      if (code === LOCK_LOST) {
        throw new MigrationError(
          "RUNNER_LOCK_LOST",
          `${filename}: the connection to the database was lost during the run. Run this again.`,
          { cause: err },
        )
      }
      const busy = code === PG_ERROR.lockNotAvailable || code === PG_ERROR.deadlockDetected
      if (!busy) {
        throw new MigrationError(
          "MIGRATION_FAILED",
          `${filename}${where}: ${describeDatabaseError(err)}`,
          { cause: err },
        )
      }
      if (attempt >= retries) {
        throw new MigrationError(
          "MIGRATION_FAILED",
          `${filename}${where}: another session kept a table locked through ${attempt + 1} attempts ` +
            `of ${lockTimeoutMs / 1000} s. Look for a long transaction in pg_stat_activity, then run this again.`,
          { cause: err },
        )
      }
      const pauseMs = Math.min(1000 * 2 ** attempt, 10_000)
      log(`  a table is busy, trying again in ${pauseMs / 1000} s (${attempt + 1}/${retries})`)
      await sleep(pauseMs)
    }
  }
}

/** See `concurrentIndexName`: an interrupted build must not pass as done. */
async function dropUnfinishedIndex(
  sql: postgres.Sql,
  name: string,
  log: (line: string) => void,
): Promise<void> {
  const [unfinished] = await sql`
    SELECT 1 FROM pg_index WHERE indexrelid = to_regclass(quote_ident(${name})) AND NOT indisvalid`
  if (!unfinished) return
  log(`  removing the unfinished index ${name} left by an interrupted run`)
  await setLockTimeout(sql, CONCURRENT_LOCK_TIMEOUT_MS)
  await sql`DROP INDEX CONCURRENTLY IF EXISTS ${sql(name)}`
}

/* ------------------------------ runner lock ------------------------------ */

/**
 * Poll instead of waiting inside `pg_advisory_lock()`. A waiting call is an
 * open transaction, `CREATE INDEX CONCURRENTLY` waits for every open
 * transaction, and the two runners would block each other for good.
 */
async function takeRunnerLock(
  sql: postgres.Sql,
  waitMs: number,
  log: (line: string) => void,
): Promise<void> {
  const deadline = Date.now() + waitMs
  for (let announced = false; ; announced = true) {
    const [row] = await sql`
      SELECT pg_try_advisory_lock(${LOCK_CLASS}::int, ${LOCK_OBJECT}::int) AS taken`
    if (row?.taken === true) return
    if (Date.now() >= deadline) {
      throw new MigrationError(
        "RUNNER_BUSY",
        `Another migration run is still in progress after ${Math.round(waitMs / 1000)} s.`,
      )
    }
    if (!announced) log("Another migration run is in progress, waiting for it to finish.")
    await sleep(POLL_MS)
  }
}

/**
 * The driver reconnects on its own after a lost connection, and the new
 * session no longer holds the lock. Checked before every step, so the runner
 * stops instead of working alongside the next one.
 */
const LOCK_LOST = "UN001"
const REQUIRE_RUNNER_LOCK = `DO $guard$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_locks
    WHERE locktype = 'advisory' AND granted AND pid = pg_backend_pid()
      AND classid = ${LOCK_CLASS} AND objid = ${LOCK_OBJECT} AND objsubid = 2
  ) THEN
    RAISE EXCEPTION 'migration runner lock lost' USING ERRCODE = '${LOCK_LOST}';
  END IF;
END $guard$;`

async function assertRunnerLockHeld(sql: postgres.Sql): Promise<void> {
  await sql.unsafe(REQUIRE_RUNNER_LOCK)
}

/* ---------------------------- schema_migrations --------------------------- */

async function ensureMigrationsTable(sql: postgres.Sql): Promise<void> {
  const columns = await migrationsTableColumns(sql)
  if (columns === null) {
    await sql`
      CREATE TABLE schema_migrations (
        filename TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        checksum TEXT
      )`
  } else if (!columns.has("checksum")) {
    await sql`ALTER TABLE schema_migrations ADD COLUMN checksum TEXT`
  }
}

/** Column names, or null when the table does not exist yet. */
async function migrationsTableColumns(sql: postgres.Sql): Promise<Set<string> | null> {
  const rows = await sql`
    SELECT attname::text AS name FROM pg_attribute
    WHERE attrelid = to_regclass('schema_migrations') AND attnum > 0 AND NOT attisdropped`
  return rows.length === 0 ? null : new Set(rows.map((row) => String(row.name)))
}

/** Works on a database no runner has touched yet, and changes nothing. */
async function readApplied(sql: postgres.Sql): Promise<AppliedMigration[]> {
  const columns = await migrationsTableColumns(sql)
  if (columns === null) return []
  const rows = columns.has("checksum")
    ? await sql`SELECT filename, applied_at, checksum FROM schema_migrations ORDER BY filename`
    : await sql`SELECT filename, applied_at, NULL AS checksum FROM schema_migrations ORDER BY filename`
  return rows.map((row) => ({
    filename: String(row.filename),
    checksum: typeof row.checksum === "string" ? row.checksum : null,
    appliedAt: row.applied_at instanceof Date ? row.applied_at : null,
  }))
}

function recordAppliedSql(file: MigrationFile): string {
  const filename = file.filename.replaceAll("'", "''")
  return `INSERT INTO schema_migrations (filename, checksum) VALUES ('${filename}', '${file.checksum}');`
}

function assertNothingEdited(edited: readonly MigrationFile[]): void {
  if (edited.length === 0) return
  const names = edited.map((file) => file.filename).join(", ")
  throw new MigrationError(
    "MIGRATION_EDITED",
    `Changed after it was applied to this database: ${names}. ` +
      "Put the original file back and make the change in a new migration.",
  )
}

function warnUnknown(unknown: readonly string[], log: (line: string) => void): void {
  if (unknown.length === 0) return
  log(
    `This database also has ${unknown.length} newer migration(s) this release does not know: ` +
      `${unknown.join(", ")}. That is expected after going back to an older release.`,
  )
}

/* --------------------------------- status --------------------------------- */

/** Every migration and where it stands. Reads only. */
export async function readMigrationStatus(
  url: string,
  options: Pick<RunMigrationsOptions, "migrationsDir" | "startupWaitMs" | "log"> = {},
): Promise<MigrationStatus[]> {
  const files = await readMigrationFiles(options.migrationsDir ?? MIGRATIONS_DIR)
  const sql = await connect(url, options)
  try {
    const applied = await readApplied(sql)
    const plan = planMigrations(files, applied)
    const appliedAt = new Map(applied.map((row) => [row.filename, row.appliedAt]))
    const pending = new Set(plan.pending.map((file) => file.filename))
    const edited = new Set(plan.edited.map((file) => file.filename))
    const stateOf = (filename: string): MigrationState =>
      pending.has(filename) ? "pending" : edited.has(filename) ? "edited" : "applied"
    return [
      ...files.map((file) => ({
        filename: file.filename,
        state: stateOf(file.filename),
        appliedAt: appliedAt.get(file.filename) ?? null,
      })),
      ...plan.unknown.map((filename) => ({
        filename,
        state: "unknown" as const,
        appliedAt: appliedAt.get(filename) ?? null,
      })),
    ].sort((a, b) => (a.filename < b.filename ? -1 : 1))
  } finally {
    await sql.end({ timeout: 5 })
  }
}

/* ------------------------------- connecting ------------------------------- */

/**
 * One connection, retried while the server is still starting. Wrong
 * credentials or an unknown database fail at once: waiting cannot fix those.
 */
async function connect(
  url: string,
  options: Pick<RunMigrationsOptions, "startupWaitMs" | "log">,
): Promise<postgres.Sql> {
  const log = options.log ?? console.log
  const waitMs = options.startupWaitMs ?? 60_000
  const deadline = Date.now() + waitMs
  for (let announced = false; ; announced = true) {
    const sql = openConnection(url, log)
    const failure = await firstContact(sql)
    if (failure === null) return sql
    await sql.end({ timeout: 0 })
    if (!isDatabaseUnavailable(failure)) {
      throw new MigrationError("DATABASE_UNAVAILABLE", describeDatabaseError(failure), {
        cause: failure,
      })
    }
    if (Date.now() >= deadline) {
      throw new MigrationError(
        "DATABASE_UNAVAILABLE",
        `The database did not accept connections within ${Math.round(waitMs / 1000)} s: ` +
          describeDatabaseError(failure),
        { cause: failure },
      )
    }
    if (!announced) log("Waiting for the database to accept connections.")
    await sleep(POLL_MS)
  }
}

function openConnection(url: string, log: (line: string) => void): postgres.Sql {
  try {
    return postgres(url, {
      max: 1,
      connect_timeout: 5,
      // 0 = never. By default the driver replaces a connection after half an
      // hour or more, which would drop the runner lock between two files.
      max_lifetime: 0,
      fetch_types: false,
      connection: { application_name: "unsealed-crm-migrate" },
      onnotice: (notice) => {
        // What a migration reports with RAISE, not "already exists".
        if (notice.code === "00000") log(`  ${notice.message}`)
      },
    })
  } catch {
    // The parser's own message quotes the address, password included.
    throw new MigrationError("INVALID_DATABASE_URL", "DATABASE_URL is not a valid Postgres URL.")
  }
}

/**
 * First query of a connection: null when it worked, else the failure.
 *
 * Also switches off the statement and idle limits a role or the URL may set:
 * they exist to protect the app from a slow query, and would cut off a long
 * index build or backfill.
 *
 * Has its own clock because the driver retries forever when a proxy accepts
 * the connection and closes it again, which is what a port mapping does while
 * the server behind it is down.
 */
async function firstContact(sql: postgres.Sql): Promise<unknown> {
  const query = sql`
    SELECT set_config('statement_timeout', '0', false),
           set_config('idle_in_transaction_session_timeout', '0', false)`.then(
    () => null,
    (err: unknown) => err,
  )
  let timer: ReturnType<typeof setTimeout> | undefined
  const noAnswer = new Promise<unknown>((resolve) => {
    const error = Object.assign(new Error("no answer from the server"), { code: "CONNECT_TIMEOUT" })
    timer = setTimeout(() => resolve(error), 6000)
  })
  try {
    return await Promise.race([query, noAnswer])
  } finally {
    clearTimeout(timer)
  }
}

async function setLockTimeout(sql: postgres.Sql, ms: number): Promise<void> {
  await sql`SELECT set_config('lock_timeout', ${`${ms}ms`}, false)`
}

/** Message, code, detail and hint of a database error, on one line. */
function describeDatabaseError(err: unknown): string {
  if (!(err instanceof Error)) return String(err)
  const { detail, hint } = err as { detail?: unknown; hint?: unknown }
  const code = databaseErrorCode(err)
  return [
    code === null ? err.message : `${err.message} (${code})`,
    typeof detail === "string" ? detail : "",
    typeof hint === "string" ? `Hint: ${hint}` : "",
  ]
    .filter((part) => part !== "")
    .join(". ")
}

/* ------------------------------ command line ------------------------------ */

const USAGE = `Usage: bun run db:migrate [--status | --dry-run]

  (no option)  apply every migration the database does not have yet
  --status     list all migrations and whether they are applied
  --dry-run    list what would be applied, change nothing`

/** Returns the exit code: 0 done, 1 failed, 2 wrong arguments. */
export async function main(args: readonly string[], env = process.env): Promise<number> {
  const unknown = args.filter((arg) => !["--status", "--dry-run", "--help"].includes(arg))
  if (unknown.length > 0 || args.length > 1) {
    console.error(
      unknown.length > 0 ? `Unknown option: ${unknown.join(" ")}` : "Choose one option.",
    )
    console.error(USAGE)
    return 2
  }
  if (args[0] === "--help") {
    console.log(USAGE)
    return 0
  }
  const url = env.DATABASE_URL
  try {
    if (!url) throw new MigrationError("INVALID_DATABASE_URL", "DATABASE_URL is required.")
    if (args[0] === "--status") return printStatus(await readMigrationStatus(url))
    await runMigrations(url, { dryRun: args[0] === "--dry-run" })
    return 0
  } catch (err) {
    console.error(`Migration failed: ${err instanceof Error ? err.message : String(err)}`)
    if (!(err instanceof MigrationError)) console.error(err)
    return 1
  }
}

function printStatus(status: readonly MigrationStatus[]): number {
  for (const { state, appliedAt, filename } of status) {
    const when = appliedAt === null ? "" : appliedAt.toISOString().slice(0, 19).replace("T", " ")
    console.log(`${state.padEnd(8)} ${when.padEnd(19)} ${filename}`)
  }
  const count = (state: MigrationState) => status.filter((row) => row.state === state).length
  console.log(
    `${count("applied")} applied, ${count("pending")} pending, ` +
      `${count("edited")} edited after being applied, ${count("unknown")} not in this release.`,
  )
  return count("edited") === 0 ? 0 : 1
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
