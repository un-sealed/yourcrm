import { describe, expect, test } from "bun:test"
import { Hono } from "hono"
import { createRateLimiter, RATE_LIMITS, tooManyRequests } from "./rate-limit"

/** Redis is never connected in unit tests, so these cover the fallback. */
describe("api/lib/rate-limit without Redis", () => {
  test("limits are still enforced, and one key does not affect another", async () => {
    const limiter = createRateLimiter("signup")
    for (let i = 0; i < RATE_LIMITS.signup.maxAttempts; i++) {
      expect((await limiter.consume("a")).allowed).toBe(true)
    }
    const refused = await limiter.consume("a")
    expect(refused.allowed).toBe(false)
    expect(refused.retryAfterMs).toBeWithin(1, RATE_LIMITS.signup.windowMs + 1)
    expect((await limiter.consume("b")).allowed).toBe(true)

    await limiter.reset("a")
    expect((await limiter.consume("a")).allowed).toBe(true)
  })

  test("429 uses the standard envelope and whole seconds", async () => {
    const app = new Hono()
    app.get("/", (c) => tooManyRequests(c, 1_200, "Slow down."))
    const res = await app.request("/")
    expect(res.status).toBe(429)
    expect(res.headers.get("retry-after")).toBe("2")
    expect(await res.json()).toEqual({ error: { code: "RATE_LIMITED", message: "Slow down." } })
  })
})
