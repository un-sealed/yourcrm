import { Redis } from "ioredis"
import { logger } from "@unsealed-crm/observability"

/**
 * The API's own Redis connection: shared rate limits, the readiness check
 * and the worker heartbeat.
 *
 * Opened by `index.ts` only. Unit tests never call `connectRedis()`, so
 * `getRedis()` stays null there and nothing reaches for a live service.
 *
 * Redis makes the API better, never slower: every option below is there so
 * that a command fails quickly instead of waiting for Redis to come back.
 */

/** Longest a request may wait for one answer from Redis. */
const COMMAND_TIMEOUT_MS = 250
const CONNECT_TIMEOUT_MS = 1_000
const MAX_RECONNECT_DELAY_MS = 2_000

let client: Redis | null = null

/** Open the connection. Resolves either way: the API also runs without Redis. */
export async function connectRedis(url: string): Promise<void> {
  const redis = new Redis(url, {
    lazyConnect: true,
    connectTimeout: CONNECT_TIMEOUT_MS,
    commandTimeout: COMMAND_TIMEOUT_MS,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 0,
    retryStrategy: (attempt) => Math.min(attempt * 200, MAX_RECONNECT_DELAY_MS),
  })
  // One line per change, not one per failed attempt to reconnect. ioredis
  // prints errors itself when nobody listens, so the handler is needed even
  // though `close` always follows.
  let isUp: boolean | undefined
  redis.on("error", () => undefined)
  redis.on("ready", () => {
    isUp = true
    logger.info("redis_connected")
  })
  redis.on("close", () => {
    if (isUp !== false) logger.warn("redis_unavailable", { rateLimits: "counted per process" })
    isUp = false
  })
  client = redis
  await redis.connect().catch(() => undefined)
}

export function getRedis(): Redis | null {
  return client
}

export async function closeRedis(): Promise<void> {
  const redis = client
  client = null
  if (!redis) return
  redis.removeAllListeners("close")
  if (redis.status === "ready") await redis.quit().catch(() => undefined)
  redis.disconnect()
}
