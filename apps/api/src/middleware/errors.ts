import type { Context } from "hono"
import { HTTPException } from "hono/http-exception"
import type { ContentfulStatusCode } from "hono/utils/http-status"
import { ReferenceNotFoundError } from "@unsealed-crm/database"
import { captureException, logger, scrubText } from "@unsealed-crm/observability"
import { takenValueOf } from "@unsealed-crm/database/src/taken-values"
import { errorEnvelope, RefusedError } from "@unsealed-crm/validation"
import type { AppEnv } from "../hono-env"

/** Centralized error shape. All errors leave the API in this envelope. */
export function notFound(c: Context<AppEnv>) {
  return c.json(
    errorEnvelope("NOT_FOUND", `No route for ${c.req.method} ${c.req.path}`, requestIdOf(c)),
    404,
  )
}

/** The last stop for anything a route did not handle itself. */
export function internalError(c: Context, err: unknown) {
  // The caller's mistake, found by Hono before our own validation ran: a body
  // that is not JSON, for example. Not worth an error report.
  if (err instanceof HTTPException && err.status < 500) {
    const code = CLIENT_ERROR_CODES[err.status] ?? "BAD_REQUEST"
    return c.json(
      errorEnvelope(code, err.message || "Bad request", requestIdOf(c)),
      err.status as ContentfulStatusCode,
    )
  }

  // The body names a record that is not in the caller's workspace. Repositories
  // check that before they store the reference; most routes check it earlier.
  if (err instanceof ReferenceNotFoundError) {
    return c.json(errorEnvelope("NOT_FOUND", err.message, requestIdOf(c)), 404)
  }

  // The value is fine and already in use, or the record is in no state for
  // this. One place for every module: the message says what to change.
  const refusal = err instanceof RefusedError ? err : takenValueOf(err)
  if (refusal) return conflict(c, refusal)

  const context = {
    requestId: requestIdOf(c),
    method: c.req.method,
    // The pattern, not the address: `/people/:id` groups errors, and some
    // addresses contain tokens.
    route: c.req.routePath,
  }

  // The caller's mistake as well, found even later.
  const refused = refusedValueCode(err)
  if (refused) {
    logger.warn("value_refused", { ...context, code: refused })
    return c.json(
      errorEnvelope(
        "BAD_REQUEST",
        "The request contains a value that is not valid.",
        requestIdOf(c),
      ),
      400,
    )
  }

  captureException(err, context)
  if (findCode(err, UNAVAILABLE_CODE)) return serviceUnavailable(c)

  const message =
    process.env.NODE_ENV === "production" ? "Internal server error" : scrubText(String(err))
  return c.json(errorEnvelope("INTERNAL_ERROR", message, requestIdOf(c)), 500)
}

/** 409 with the message next to the field it is about, in the shape of a validation error. */
function conflict(c: Context, { message, field }: { message: string; field?: string }) {
  const details = field ? { formErrors: [], fieldErrors: { [field]: [message] } } : undefined
  return c.json(errorEnvelope("CONFLICT", message, requestIdOf(c), details), 409)
}

/**
 * 503: the request was fine, something it needs is down. Clients must be
 * able to tell this from 401, or an outage looks like being signed out.
 */
export function serviceUnavailable(c: Context) {
  return c.json(
    errorEnvelope(
      "SERVICE_UNAVAILABLE",
      "The service is temporarily unavailable. Please try again in a moment.",
      requestIdOf(c),
    ),
    503,
  )
}

const CLIENT_ERROR_CODES: Record<number, string> = {
  401: "UNAUTHORIZED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  413: "PAYLOAD_TOO_LARGE",
  415: "UNSUPPORTED_MEDIA_TYPE",
  429: "RATE_LIMITED",
}

/**
 * Failures to reach a server at all: network errors, the Postgres driver's
 * own codes, and SQLSTATEs for "shutting down", "starting up", "too many
 * connections" and broken connections. Also 57014, a query that was cancelled
 * after DATABASE_STATEMENT_TIMEOUT_MS: the database is there, but too busy.
 */
const UNAVAILABLE_CODE =
  /^(ECONN|EPIPE|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|CONNECT_TIMEOUT|CONNECTION_|08|57P0|57014|53300)/

/**
 * SQLSTATEs for a value Postgres cannot read or store: an id that is not a
 * uuid, a NUL character, a number or date out of range, a text longer than
 * its column.
 *
 * Anyone can send those, on some routes without signing in. Reported as our
 * errors, one visitor in a loop would use up what the error tracker accepts
 * per minute and hide the real ones.
 */
const BAD_VALUE_CODE = /^22(P02|P05|021|001|003|007|008)$/

/** The code, when the database refused a value the caller sent. */
export function refusedValueCode(err: unknown): string | undefined {
  return findCode(err, BAD_VALUE_CODE)
}

/** The first matching error code. Drizzle wraps the driver's error, so look at the causes too. */
function findCode(err: unknown, pattern: RegExp): string | undefined {
  for (let current = err, depth = 0; current instanceof Error && depth < 5; depth++) {
    const { code } = current as { code?: unknown }
    if (typeof code === "string" && pattern.test(code)) return code
    current = current.cause
  }
  return undefined
}

function requestIdOf(c: Context): string | undefined {
  return c.get("requestId") as string | undefined
}
