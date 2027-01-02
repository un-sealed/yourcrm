import { loadEnv } from "@unsealed-crm/config"
import { logger } from "@unsealed-crm/observability"
import { Redis, type RedisOptions } from "ioredis"

/**
 * What a connection is for decides what it does while Redis is away.
 *
 * - `producer`: somebody waits for an answer, often a person in front of a web
 *   page. It fails within about a second instead of waiting for Redis.
 * - `worker`: BullMQ blocks on it for as long as there is nothing to do, and
 *   insists on trying for ever.
 * - `subscriber`: only listens. It subscribes again by itself after a
 *   reconnect.
 */
export type RedisPurpose = "producer" | "worker" | "subscriber"

const OPTIONS: Record<RedisPurpose, RedisOptions> = {
  producer: {
    connectTimeout: 1_000,
    commandTimeout: 1_000,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
  },
  worker: { maxRetriesPerRequest: null },
  subscriber: { maxRetriesPerRequest: null },
}

const MAX_RECONNECT_DELAY_MS = 2_000

const open = new Set<Redis>()

/** A new connection, closed again by `closeAllRedis()`. It connects by itself. */
export function createRedis(purpose: RedisPurpose, url = loadEnv().REDIS_URL): Redis {
  const redis = new Redis(url, {
    ...OPTIONS[purpose],
    retryStrategy: (attempt) => Math.min(attempt * 200, MAX_RECONNECT_DELAY_MS),
  })
  // One line per change, not one per failed attempt to reconnect. `close`
  // follows every error but does not know the reason, so keep that for it.
  let isUp: boolean | undefined
  let reason: unknown
  redis.on("error", (err) => {
    reason = err
  })
  redis.on("ready", () => {
    isUp = true
    reason = undefined
    logger.info("redis_connected", { connection: purpose })
  })
  redis.on("close", () => {
    if (isUp !== false && open.has(redis)) {
      logger.warn("redis_unavailable", { connection: purpose, error: reason })
    }
    isUp = false
  })
  open.add(redis)
  return redis
}

/** For shutdown, after everything that uses a connection is closed. */
export async function closeAllRedis(): Promise<void> {
  const connections = [...open]
  open.clear()
  await Promise.all(
    connections.map(async (redis) => {
      if (redis.status === "ready") await redis.quit().catch(() => undefined)
      redis.disconnect()
    }),
  )
}
