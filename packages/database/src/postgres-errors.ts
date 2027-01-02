import { DrizzleQueryError } from "drizzle-orm"

/**
 * Error code of a database failure, or null.
 *
 * Returns the SQLSTATE of a Postgres error ("23505") or the driver's code
 * for a connection problem ("ECONNREFUSED"). drizzle wraps what the driver
 * throws in its own error and keeps the original in `cause`, so checking
 * `instanceof PostgresError` on what a query rejected with never matches:
 * look through the causes instead.
 */
export function databaseErrorCode(err: unknown): string | null {
  let current: unknown = err
  for (let depth = 0; depth < 5; depth += 1) {
    if (typeof current !== "object" || current === null) return null
    const { code, cause } = current as { code?: unknown; cause?: unknown }
    if (typeof code === "string" && code !== "") return code
    current = cause
  }
  return null
}

/** SQLSTATEs the package reacts to, by name. */
export const PG_ERROR = {
  uniqueViolation: "23505",
  exclusionViolation: "23P01",
  foreignKeyViolation: "23503",
  lockNotAvailable: "55P03",
  deadlockDetected: "40P01",
  queryCanceled: "57014",
  cannotConnectNow: "57P03",
  tooManyConnections: "53300",
} as const

/**
 * True for what a failed query is rejected with. Its message is the whole SQL
 * statement with its values, so it is for the log and never for a person.
 */
export function isQueryError(err: unknown): boolean {
  return err instanceof DrizzleQueryError
}

export function isUniqueViolation(err: unknown): boolean {
  return databaseErrorCode(err) === PG_ERROR.uniqueViolation
}

/** A row that overlaps another one where an EXCLUDE constraint forbids it. */
export function isExclusionViolation(err: unknown): boolean {
  return databaseErrorCode(err) === PG_ERROR.exclusionViolation
}

/**
 * True for failures that mean "the server is not answering yet", as opposed
 * to "the server answered and said no" (wrong password, unknown database).
 */
export function isDatabaseUnavailable(err: unknown): boolean {
  const code = databaseErrorCode(err)
  return code !== null && UNAVAILABLE_CODES.has(code)
}

const UNAVAILABLE_CODES: ReadonlySet<string> = new Set([
  PG_ERROR.cannotConnectNow, // "the database system is starting up"
  PG_ERROR.tooManyConnections,
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EPIPE",
  // A compose service name does not resolve until its container is running.
  "ENOTFOUND",
  "EAI_AGAIN",
  "CONNECT_TIMEOUT",
  "CONNECTION_CLOSED",
  "CONNECTION_DESTROYED",
])
