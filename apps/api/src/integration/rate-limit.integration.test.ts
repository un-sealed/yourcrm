import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { Redis } from "ioredis"
import { createRateLimiter, RATE_LIMITS } from "../lib/rate-limit"
import { closeRedis, connectRedis } from "../lib/redis"

/**
 * The shared limits against a real Redis: however many API processes add to
 * a count it stays one count, and it always ends.
 *
 * Runs only when `TEST_REDIS_URL` names a server, for example
 * `TEST_REDIS_URL=redis://127.0.0.1:6379/15 bun test src/integration`.
 * It removes every key it adds.
 */
const url = process.env.TEST_REDIS_URL

const { maxAttempts, windowMs } = RATE_LIMITS.signup

describe.skipIf(!url)("rate limits shared through Redis", () => {
  let redis: Redis
  let existing: string[] = []
  // Each keeps its own count in memory, exactly like two processes do.
  const first = createRateLimiter("signup")
  const second = createRateLimiter("signup")

  const counters = async () => {
    const keys = await redis.keys("unsealed-crm:rate-limit:signup:*")
    return keys.filter((key) => !existing.includes(key))
  }

  beforeAll(async () => {
    redis = new Redis(url!)
    existing = await redis.keys("unsealed-crm:rate-limit:signup:*")
    await connectRedis(url!)
  })

  afterAll(async () => {
    const added = await counters()
    if (added.length > 0) await redis.del(...added)
    await redis.quit()
    await closeRedis()
  })

  test("two processes share one budget, even when everybody asks at once", async () => {
    const caller = crypto.randomUUID()
    const answers = await Promise.all(
      Array.from({ length: maxAttempts * 3 }, (_, i) => (i % 2 ? first : second).consume(caller)),
    )
    expect(answers.filter(({ allowed }) => allowed)).toHaveLength(maxAttempts)
    const refused = answers.find(({ allowed }) => !allowed)
    expect(refused?.retryAfterMs).toBeWithin(1, windowMs + 1)
  })

  test("a caller is let back in when the window ends", async () => {
    const before = await counters()
    const caller = crypto.randomUUID()
    for (let i = 0; i <= maxAttempts; i++) await first.consume(caller)
    expect((await second.consume(caller)).allowed).toBe(false)

    const [key] = (await counters()).filter((name) => !before.includes(name))
    await redis.pexpire(key!, 40)
    await Bun.sleep(80)
    expect((await first.consume(caller)).allowed).toBe(true)
  })

  test("a counter without an expiry gets one, so nobody is locked out for good", async () => {
    const before = await counters()
    const caller = crypto.randomUUID()
    await first.consume(caller)
    const [key] = (await counters()).filter((name) => !before.includes(name))
    await redis.persist(key!)
    await first.consume(caller)
    expect(await redis.pttl(key!)).toBeWithin(1, windowMs + 1)
  })

  test("a reset counts for every process", async () => {
    const caller = crypto.randomUUID()
    for (let i = 0; i <= maxAttempts; i++) await first.consume(caller)
    await second.reset(caller)
    expect((await first.consume(caller)).allowed).toBe(true)
  })

  test("keys do not show who the caller is", async () => {
    const caller = `${crypto.randomUUID()}@example.com`
    await first.consume(caller)
    expect((await counters()).filter((key) => key.includes(caller))).toEqual([])
  })
})
