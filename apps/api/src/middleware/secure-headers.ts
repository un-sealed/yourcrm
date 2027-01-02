import { createMiddleware } from "hono/factory"
import type { AppEnv } from "../hono-env"

/**
 * Response headers for an API that only ever answers with data.
 *
 * Nothing here is meant to be rendered, so the browser is told to treat an
 * answer as exactly what it claims to be, to run nothing in it and to show
 * it in no frame, should somebody get a victim to open one directly.
 */
const HEADERS = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
  "referrer-policy": "no-referrer",
}

/** A year. Without `includeSubDomains`: other hosts are not ours to decide for. */
const HSTS = "max-age=31536000"

export function secureHeaders(appUrl: string) {
  const isHttps = new URL(appUrl).protocol === "https:"
  return createMiddleware<AppEnv>(async (c, next) => {
    for (const [name, value] of Object.entries(HEADERS)) c.header(name, value)
    if (isHttps) c.header("strict-transport-security", HSTS)
    await next()
    // Answers hold customer data and must not stay in a browser or proxy
    // cache. A route that knows better sets its own value.
    if (!c.res.headers.has("cache-control")) c.header("cache-control", "no-store")
  })
}
