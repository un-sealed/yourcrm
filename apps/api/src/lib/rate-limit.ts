import { createHash } from "node:crypto"
import type { Context } from "hono"
import {
  ACCOUNT_RATE_LIMITS,
  decideRateLimit,
  createAccountRateLimiters,
  LOGIN_RATE_LIMITS,
  MemoryRateLimiter,
  type AccountRateLimiters,
  type LoginRateLimiters,
  type RateLimitDecision,
  type RateLimiter,
  type RateLimitRule,
} from "@unsealed-crm/auth"
import { errorEnvelope } from "@unsealed-crm/validation"
import { getRedis } from "./redis"

const MINUTE = 60_000

/** Every budget in one place, so they can be compared and reviewed together. */
export const RATE_LIMITS = {
  /**
   * Backstop for everything under `/api`, per address. Large on purpose: a
   * whole office shares one address and must never notice it.
   */
  global: { maxAttempts: 3_000, windowMs: MINUTE },
  apiKey: { maxAttempts: 600, windowMs: MINUTE },
  /**
   * What an AI assistant may ask for with one key, next to the limit above. Two
   * a second is more than a conversation needs; a loop runs into it quickly.
   */
  mcpCall: { maxAttempts: 120, windowMs: MINUTE },
  loginIp: LOGIN_RATE_LIMITS.perIp,
  loginAccount: LOGIN_RATE_LIMITS.perAccount,
  signup: { maxAttempts: 20, windowMs: 60 * MINUTE },
  accountResetIp: ACCOUNT_RATE_LIMITS.resetIp,
  accountResetEmail: ACCOUNT_RATE_LIMITS.resetEmail,
  accountConfirmMail: ACCOUNT_RATE_LIMITS.confirmMail,
  accountLinkIp: ACCOUNT_RATE_LIMITS.linkIp,
  accountPassword: ACCOUNT_RATE_LIMITS.password,
  accountCode: ACCOUNT_RATE_LIMITS.code,
  accountCodeDay: ACCOUNT_RATE_LIMITS.codeDay,
  accountNewWorkspace: ACCOUNT_RATE_LIMITS.newWorkspace,
  /**
   * Invitations go from our address to anybody an admin names, with a
   * workspace name they chose. Enough for a large team, too few for spam.
   */
  invite: { maxAttempts: 100, windowMs: 60 * MINUTE },
  portalLinkIp: { maxAttempts: 30, windowMs: 10 * MINUTE },
  /** Each of these sends an email to somebody who may not have asked for it. */
  portalLinkEmail: { maxAttempts: 5, windowMs: 10 * MINUTE },
  formSubmit: { maxAttempts: 30, windowMs: 10 * MINUTE },
  booking: { maxAttempts: 20, windowMs: 10 * MINUTE },
  /**
   * Each of these logs in at a server the caller names, from our address.
   * Without a limit a free workspace could guess mail passwords through us.
   */
  connectionCheck: { maxAttempts: 30, windowMs: 10 * MINUTE },
  /**
   * Links that store one file each, per person. A file counts before anybody
   * has seen it, so this also limits what a script can leave behind. Generous
   * enough to drop a whole folder on a record.
   */
  fileUpload: { maxAttempts: 300, windowMs: 10 * MINUTE },
  clientErrorIp: { maxAttempts: 30, windowMs: MINUTE },
  /**
   * All callers together, so a flood cannot fill the log. Far fewer go on to
   * the error tracker: see `untrusted` in `@unsealed-crm/observability`.
   */
  clientErrorTotal: { maxAttempts: 300, windowMs: MINUTE },
} satisfies Record<string, RateLimitRule>

export type RateLimitName = keyof typeof RATE_LIMITS

/**
 * Count one attempt and set the expiry in a single step. Two separate
 * commands could leave a counter without an expiry if the process died
 * between them, and that caller would be locked out for good.
 */
const CONSUME = `
local count = redis.call("INCR", KEYS[1])
local ttl = redis.call("PTTL", KEYS[1])
if ttl < 0 then
  ttl = tonumber(ARGV[1])
  redis.call("PEXPIRE", KEYS[1], ttl)
end
return { count, ttl }
`

/** How long to leave Redis alone after it failed to answer. */
const REDIS_PAUSE_MS = 2_000
let redisPausedUntil = 0

/** Run one command, or return null at once when Redis cannot be relied on. */
async function tryRedis<T>(
  run: (redis: NonNullable<ReturnType<typeof getRedis>>) => Promise<T>,
): Promise<T | null> {
  const redis = getRedis()
  if (!redis || Date.now() < redisPausedUntil) return null
  try {
    return await run(redis)
  } catch {
    // A server that hangs costs every command its full timeout. Paying that
    // once every two seconds is fine, paying it on every request is not.
    redisPausedUntil = Date.now() + REDIS_PAUSE_MS
    return null
  }
}

/**
 * Counts in Redis, so all API processes enforce one limit, and in this
 * process as well. The second count costs next to nothing and means that
 * losing Redis does not hand everybody a fresh budget.
 */
class SharedRateLimiter implements RateLimiter {
  private readonly local: MemoryRateLimiter

  constructor(
    private readonly name: RateLimitName,
    private readonly rule: RateLimitRule,
  ) {
    this.local = new MemoryRateLimiter(rule)
  }

  async consume(key: string): Promise<RateLimitDecision> {
    const id = this.idOf(key)
    const local = await this.local.consume(id)
    const shared = await tryRedis(
      (redis) => redis.eval(CONSUME, 1, id, this.rule.windowMs) as Promise<[number, number]>,
    )
    return shared ? decideRateLimit(this.rule, shared[0], shared[1]) : local
  }

  async reset(key: string): Promise<void> {
    const id = this.idOf(key)
    await this.local.reset(id)
    await tryRedis((redis) => redis.del(id))
  }

  /** Keys are hashed: they contain emails, addresses and API keys. */
  private idOf(key: string): string {
    const hash = createHash("sha256").update(key).digest("base64url").slice(0, 32)
    return `unsealed-crm:rate-limit:${this.name}:${hash}`
  }
}

export function createRateLimiter(name: RateLimitName): RateLimiter {
  return new SharedRateLimiter(name, RATE_LIMITS[name])
}

/** The login pair `loginUser()` takes, counted across API processes. */
export function createSharedLoginLimiters(): LoginRateLimiters {
  return { perIp: createRateLimiter("loginIp"), perAccount: createRateLimiter("loginAccount") }
}

/** The limits around an account (`createAccountService()`), counted across API processes. */
export function createSharedAccountLimiters(): AccountRateLimiters {
  return createAccountRateLimiters((name) =>
    createRateLimiter(`account${name[0]?.toUpperCase()}${name.slice(1)}` as RateLimitName),
  )
}

/** 429 in the standard envelope, with `Retry-After` in whole seconds. */
export function tooManyRequests(
  c: Context,
  retryAfterMs: number,
  message = "Too many requests. Please try again later.",
) {
  c.header("retry-after", String(Math.ceil(retryAfterMs / 1000)))
  return c.json(errorEnvelope("RATE_LIMITED", message, c.get("requestId")), 429)
}
