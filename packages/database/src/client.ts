import { setTimeout as sleep } from "node:timers/promises"
import { loadEnv, type Env } from "@unsealed-crm/config"
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js"
import postgres from "postgres"
import * as schema from "./schema"

export type Database = PostgresJsDatabase<typeof schema>

let db: Database | null = null
let openedFor: string | null = null
let sqlClient: postgres.Sql | null = null
let closing: Promise<void> | null = null

/** Seconds to wait for the server to answer a new connection. */
const CONNECT_TIMEOUT_S = 10
/** Seconds an unused connection stays open after a busy moment. */
const IDLE_TIMEOUT_S = 60

/** Nothing listens here. A test that names no database must not find the developer's own. */
const NOWHERE = "postgres://127.0.0.1:9/a-test-names-its-own-database"

/**
 * Shared database client. This is the ONLY place a postgres connection is
 * created — apps and domain services import `getDb()`, never `postgres()`.
 */
export function getDb(connectionString?: string): Database {
  if (db) {
    if (connectionString && connectionString !== openedFor) {
      throw new Error("getDb() is connected to another database. Call closeDb() first.")
    }
    return db
  }
  // Resolve through @unsealed-crm/config, not raw process.env. The config schema
  // validates DATABASE_URL and supplies the local default, so reading
  // process.env directly gave two sources of truth: getEnv() would succeed
  // while getDb() threw, producing a 500 at request time instead of a clear
  // failure at boot. That surfaced as "invalid email or password" on login.
  const env = loadEnv()
  const inNamelessTest = process.env.NODE_ENV === "test" && !process.env.DATABASE_URL
  const url = connectionString ?? (inNamelessTest ? NOWHERE : env.DATABASE_URL)
  if (!url) throw new Error("DATABASE_URL is required (see .env.example)")
  openedFor = url
  sqlClient = postgres(url, poolOptions(env))
  db = drizzle(sqlClient, { schema })
  return db
}

/**
 * Pool settings of one process. Anything Postgres itself understands can
 * still be overridden in the URL (`?statement_timeout=60000`).
 */
export function poolOptions(
  env: Pick<Env, "DATABASE_POOL_MAX" | "DATABASE_STATEMENT_TIMEOUT_MS">,
  applicationName = process.env.PGAPPNAME ?? applicationNameOf(process.argv[1]),
) {
  return {
    max: env.DATABASE_POOL_MAX,
    // No named prepared statements: they do not survive a transaction-mode
    // pooler between the app and the server.
    prepare: false,
    connect_timeout: CONNECT_TIMEOUT_S,
    idle_timeout: IDLE_TIMEOUT_S,
    connection: {
      // Shown by pg_stat_activity: who holds this lock, who runs this query?
      application_name: applicationName,
      // Set per session, so the migration runner (its own connection) and
      // psql are not affected.
      statement_timeout: env.DATABASE_STATEMENT_TIMEOUT_MS,
    },
  }
}

/**
 * Name a process after what it runs: `apps/api/...` is `unsealed-crm-api`,
 * `packages/database/src/seed.ts` is `unsealed-crm-seed`.
 */
export function applicationNameOf(entryFile: string | undefined): string {
  const path = (entryFile ?? "").replaceAll("\\", "/")
  const name =
    /(?:^|\/)apps\/([^/]+)\//.exec(path)?.[1] ?? /([^/]+?)(?:\.[a-z]+)?$/i.exec(path)?.[1]
  // Postgres keeps 63 characters.
  return (name ? `unsealed-crm-${name}` : "unsealed-crm").slice(0, 63)
}

/**
 * Close the pool after letting running and queued queries finish. Call it on
 * shutdown AFTER the process stopped taking requests or jobs: a query that
 * starts once closing has begun is rejected.
 *
 * `timeoutSeconds` bounds the wait; whatever still runs then is cut off. A
 * later `getDb()` opens a new pool.
 */
export function closeDb({ timeoutSeconds = 5 }: { timeoutSeconds?: number } = {}): Promise<void> {
  if (!sqlClient) return closing ?? Promise.resolve()
  const pool = sqlClient
  sqlClient = null
  db = null
  closing = drain(pool, timeoutSeconds * 1000).finally(() => {
    closing = null
  })
  return closing
}

/**
 * The driver's `end()` waits for statements it has already sent, but not for
 * queries still waiting for a free connection: it returns, then runs those on
 * connections it opens again and never closes. Queries are served in order,
 * so once one more query has been answered none is waiting any more.
 */
async function drain(pool: postgres.Sql, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs
  const giveUp = new AbortController()
  await Promise.race([
    pool`SELECT 1`.catch(() => {}),
    sleep(timeoutMs, undefined, { signal: giveUp.signal }).catch(() => {}),
  ])
  giveUp.abort()
  await pool.end({ timeout: Math.max(0, deadline - Date.now()) / 1000 })
}

export { schema }
