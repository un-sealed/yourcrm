import { describe, expect, test } from "bun:test"
import { MemoryRateLimiter, RateLimitedError } from "./index"

const RULE = { maxAttempts: 3, windowMs: 1_000 }

describe("auth/rate-limit memory limiter", () => {
  test("allows up to the limit, then says how long to wait", async () => {
    const limiter = new MemoryRateLimiter(RULE)
    const now = 1_000_000
    expect(await limiter.consume("a", now)).toEqual({
      allowed: true,
      limit: 3,
      remaining: 2,
      retryAfterMs: 0,
    })
    await limiter.consume("a", now + 100)
    expect((await limiter.consume("a", now + 200)).remaining).toBe(0)
    expect(await limiter.consume("a", now + 400)).toEqual({
      allowed: false,
      limit: 3,
      remaining: 0,
      retryAfterMs: 600,
    })
  })

  test("recovers when the window ends, however often it was refused", async () => {
    const limiter = new MemoryRateLimiter(RULE)
    for (let i = 0; i < 20; i++) await limiter.consume("a", 0)
    expect((await limiter.consume("a", 999)).allowed).toBe(false)
    expect((await limiter.consume("a", 1_000)).allowed).toBe(true)
  })

  test("keys do not affect each other, and a reset clears only its own", async () => {
    const limiter = new MemoryRateLimiter({ maxAttempts: 1, windowMs: 1_000 })
    await limiter.consume("a", 0)
    await limiter.consume("b", 0)
    await limiter.reset("a")
    expect((await limiter.consume("a", 1)).allowed).toBe(true)
    expect((await limiter.consume("b", 1)).allowed).toBe(false)
  })

  test("forgets expired keys, so memory does not grow for ever", async () => {
    const limiter = new MemoryRateLimiter(RULE)
    for (let i = 0; i < 500; i++) await limiter.consume(`visitor-${i}`, i)
    expect(limiter.size).toBe(500)
    await limiter.consume("later", 1_250)
    // visitor-0..250 ended by then; the rest are still inside their window.
    expect(limiter.size).toBe(250)
    await limiter.consume("much-later", 60_000)
    expect(limiter.size).toBe(1)
  })

  test("a restarted window moves the key to the back of the expiry order", async () => {
    const limiter = new MemoryRateLimiter(RULE)
    await limiter.consume("early", 0)
    await limiter.consume("other", 500)
    await limiter.consume("early", 1_000)
    await limiter.consume("tick", 1_600)
    // "other" (ended at 1500) is gone although "early" was first inserted.
    expect(limiter.size).toBe(2)
  })

  test("a flood of distinct keys is capped, dropping the oldest", async () => {
    const limiter = new MemoryRateLimiter(RULE, 100)
    for (let i = 0; i < 1_000; i++) await limiter.consume(`flood-${i}`, 0)
    expect(limiter.size).toBe(100)
    expect((await limiter.consume("flood-999", 0)).remaining).toBe(1)
  })

  test("the error carries the wait and the standard auth shape", () => {
    const err = new RateLimitedError("Slow down", 1_500)
    expect(err.code).toBe("RATE_LIMITED")
    expect(err.status).toBe(429)
    expect(err.retryAfterMs).toBe(1_500)
  })
})
