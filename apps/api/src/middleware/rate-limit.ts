import { createMiddleware } from "hono/factory"
import type { RateLimiter } from "@unsealed-crm/auth"
import type { AppEnv } from "../hono-env"
import { rateLimitAddressOf } from "../lib/client-ip"
import { tooManyRequests } from "../lib/rate-limit"

/** One budget per caller address for everything mounted after this. */
export function rateLimitByIp(limiter: RateLimiter) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const { allowed, retryAfterMs } = await limiter.consume(rateLimitAddressOf(c))
    if (!allowed) return tooManyRequests(c, retryAfterMs)
    await next()
  })
}
