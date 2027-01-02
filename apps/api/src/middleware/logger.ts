import { createMiddleware } from "hono/factory"
import { logger as log } from "@unsealed-crm/observability"
import type { AppEnv } from "../hono-env"

/** Asked every few seconds by load balancers; only worth a line when debugging. */
const PROBES = new Set(["/health", "/ready"])

/** Structured request logging: method, path, status, duration, request id. */
export function logger() {
  return createMiddleware<AppEnv>(async (c, next) => {
    const start = Date.now()
    await next()
    log[PROBES.has(c.req.path) ? "debug" : "info"]("http_request", {
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      durationMs: Date.now() - start,
      requestId: c.get("requestId"),
    })
  })
}
