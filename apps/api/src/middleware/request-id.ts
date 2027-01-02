import { createMiddleware } from "hono/factory"
import type { AppEnv } from "../hono-env"

/**
 * What a caller may send as its own id. It ends up in log lines and in the
 * 64-character `audit_events.correlation_id`: a longer one made the audit
 * insert fail after the change itself had been saved, which let a caller
 * edit records without leaving a trace.
 */
const ACCEPTED_ID = /^[\w.:-]{1,64}$/

/**
 * Request/correlation ID. Every response carries `x-request-id`; every log
 * line and audit row downstream uses it (spec 00 cross-cutting reqs).
 */
export function requestId() {
  return createMiddleware<AppEnv>(async (c, next) => {
    const incoming = c.req.header("x-request-id")?.trim() ?? ""
    const id = ACCEPTED_ID.test(incoming) ? incoming : crypto.randomUUID()
    c.set("requestId", id)
    c.header("x-request-id", id)
    await next()
  })
}
