import { createMiddleware } from "hono/factory"
import { logger } from "@unsealed-crm/observability"
import type { AppEnv } from "../hono-env"
import { resolveClientIp, socketAddressOf } from "../lib/client-ip"

/**
 * Work out the caller's address once, before anything needs it. It has to
 * run early: the body limit may replace the request object, and the address
 * can only be looked up with the original one.
 */
export function clientIp(trustedHops: number) {
  let warned = false
  return createMiddleware<AppEnv>(async (c, next) => {
    const forwardedFor = c.req.header("x-forwarded-for")
    if (forwardedFor && trustedHops === 0 && !warned) {
      // Said once, because anyone can send this header. When it really does
      // come from a proxy, all visitors share that proxy's rate limits.
      warned = true
      logger.warn("forwarded_for_ignored", {
        hint: "Behind a reverse proxy? Set TRUSTED_PROXY_HOPS.",
      })
    }
    c.set("clientIp", resolveClientIp(socketAddressOf(c), forwardedFor, trustedHops) ?? "unknown")
    await next()
  })
}
