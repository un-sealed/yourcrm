import { AuthError } from "./errors"

/**
 * Rate limiting contract, plus the in-memory version.
 *
 * The interface is async because the real store is shared: `apps/api` counts
 * in Redis so several API processes enforce ONE limit, and uses
 * `MemoryRateLimiter` while Redis is unreachable. Tests use the in-memory
 * version directly, which keeps them free of live services.
 *
 * Windows are fixed, not sliding: a key gets `maxAttempts` from its first
 * attempt until `windowMs` later, then starts afresh.
 */

export type RateLimitRule = {
  /** Attempts one key may make per window. */
  maxAttempts: number
  /** Window length in ms, counted from the key's first attempt. */
  windowMs: number
}

export type RateLimitDecision = {
  allowed: boolean
  limit: number
  /** Attempts left in this window. */
  remaining: number
  /** How long until the key may try again; 0 when this attempt is allowed. */
  retryAfterMs: number
}

export interface RateLimiter {
  /**
   * Count one attempt against `key` and say whether it may go ahead. `now` is
   * for tests of the in-memory version; a shared store uses its own clock.
   */
  consume(key: string, now?: number): Promise<RateLimitDecision>
  /** Forget a key, e.g. when a correct password clears earlier mistakes. */
  reset(key: string): Promise<void>
}

/** The one place a count becomes a decision, so every store agrees. */
export function decideRateLimit(
  rule: RateLimitRule,
  count: number,
  windowEndsInMs: number,
): RateLimitDecision {
  const allowed = count <= rule.maxAttempts
  return {
    allowed,
    limit: rule.maxAttempts,
    remaining: Math.max(0, rule.maxAttempts - count),
    // Never 0 for a refusal: "retry after 0 seconds" invites a tight loop.
    retryAfterMs: allowed ? 0 : Math.max(1, windowEndsInMs),
  }
}

type Bucket = { count: number; resetAt: number }

/** More keys than one process sees in a window, unless it is being flooded. */
const DEFAULT_MAX_KEYS = 50_000

export class MemoryRateLimiter implements RateLimiter {
  /**
   * Every window has the same length and a key is re-inserted when its window
   * restarts, so insertion order IS expiry order. That makes dropping old
   * keys a walk from the front that stops at the first live one.
   */
  private readonly buckets = new Map<string, Bucket>()

  constructor(
    private readonly rule: RateLimitRule,
    private readonly maxKeys = DEFAULT_MAX_KEYS,
  ) {}

  async consume(key: string, now = Date.now()): Promise<RateLimitDecision> {
    this.dropExpired(now)
    let bucket = this.buckets.get(key)
    if (!bucket) {
      this.makeRoom()
      bucket = { count: 0, resetAt: now + this.rule.windowMs }
      this.buckets.set(key, bucket)
    }
    bucket.count += 1
    return decideRateLimit(this.rule, bucket.count, bucket.resetAt - now)
  }

  async reset(key: string): Promise<void> {
    this.buckets.delete(key)
  }

  /** Drop every counter. */
  clear(): void {
    this.buckets.clear()
  }

  /** Keys currently held; lets tests prove memory stays bounded. */
  get size(): number {
    return this.buckets.size
  }

  private dropExpired(now: number): void {
    for (const [key, bucket] of this.buckets) {
      if (now < bucket.resetAt) return
      this.buckets.delete(key)
    }
  }

  /** A flood of distinct keys costs the oldest counters, never the process. */
  private makeRoom(): void {
    for (const key of this.buckets.keys()) {
      if (this.buckets.size < this.maxKeys) return
      this.buckets.delete(key)
    }
  }
}

export type LoginRateLimiters = {
  perIp: RateLimiter
  perAccount: RateLimiter
}

const TEN_MINUTES_MS = 10 * 60 * 1000

/** Spec 04 login budgets: one network may hold many people, one account may not. */
export const LOGIN_RATE_LIMITS = {
  perIp: { maxAttempts: 30, windowMs: TEN_MINUTES_MS },
  perAccount: { maxAttempts: 10, windowMs: TEN_MINUTES_MS },
} satisfies Record<keyof LoginRateLimiters, RateLimitRule>

/** In-memory login limiters, for tests and for callers without a shared store. */
export function createLoginRateLimiters(): LoginRateLimiters {
  return {
    perIp: new MemoryRateLimiter(LOGIN_RATE_LIMITS.perIp),
    perAccount: new MemoryRateLimiter(LOGIN_RATE_LIMITS.perAccount),
  }
}

const MINUTE_MS = 60 * 1000
const HOUR_MS = 60 * MINUTE_MS

/** Limits of everything around an account except the login itself. */
export const ACCOUNT_RATE_LIMITS = {
  /** Reset mails asked for from one network, and for one mailbox (with or without an account). */
  resetIp: { maxAttempts: 20, windowMs: HOUR_MS },
  resetEmail: { maxAttempts: 5, windowMs: HOUR_MS },
  /** Confirmation mails one person asks for, at their own or a new address. */
  confirmMail: { maxAttempts: 5, windowMs: HOUR_MS },
  /**
   * Links opened from one network. They cannot be guessed; this protects the
   * database. An invitation takes two, and a whole office may join at once.
   */
  linkIp: { maxAttempts: 300, windowMs: TEN_MINUTES_MS },
  /** The password typed again by somebody who is signed in, perhaps on a stolen session. */
  password: { maxAttempts: 10, windowMs: TEN_MINUTES_MS },
  /**
   * Codes for one account. Three of a million are right at any moment, so the
   * second limit keeps somebody who knows the password below 1 in 10,000 a day.
   */
  code: { maxAttempts: 10, windowMs: 15 * MINUTE_MS },
  codeDay: { maxAttempts: 30, windowMs: 24 * HOUR_MS },
  newWorkspace: { maxAttempts: 10, windowMs: 24 * HOUR_MS },
} satisfies Record<string, RateLimitRule>

export type AccountRateLimiters = Record<keyof typeof ACCOUNT_RATE_LIMITS, RateLimiter>

/** One limiter per budget; `create` is `MemoryRateLimiter` unless the caller shares them. */
export function createAccountRateLimiters(
  create: (name: keyof typeof ACCOUNT_RATE_LIMITS) => RateLimiter = (name) =>
    new MemoryRateLimiter(ACCOUNT_RATE_LIMITS[name]),
): AccountRateLimiters {
  const names = Object.keys(ACCOUNT_RATE_LIMITS) as (keyof typeof ACCOUNT_RATE_LIMITS)[]
  return Object.fromEntries(names.map((name) => [name, create(name)])) as AccountRateLimiters
}

/** A refused attempt. `retryAfterMs` becomes the HTTP `Retry-After` header. */
export class RateLimitedError extends AuthError {
  readonly retryAfterMs: number
  constructor(message: string, retryAfterMs: number) {
    super("RATE_LIMITED", message, 429)
    this.name = "RateLimitedError"
    this.retryAfterMs = retryAfterMs
  }
}

/** Count one attempt, or throw. */
export async function spendAttempt(
  limiter: RateLimiter,
  key: string,
  message = "Too many attempts. Wait a few minutes, then try again.",
  now = Date.now(),
): Promise<void> {
  const { allowed, retryAfterMs } = await limiter.consume(key, now)
  if (!allowed) throw new RateLimitedError(message, retryAfterMs)
}
