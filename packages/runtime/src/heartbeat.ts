import { ALL_QUEUES } from "@unsealed-crm/workflows"
import { withProducer } from "./queues"

/**
 * How the API knows that a worker is alive: the worker writes this key again
 * and again, and it disappears when the worker does. `/ready` of the API reads
 * it, so both use the same Redis database.
 */
export const WORKER_HEARTBEAT_KEY = "unsealed-crm:worker:heartbeat"
export const WORKER_HEARTBEAT_EVERY_MS = 15_000
const EXPIRES_AFTER_SECONDS = 60

export async function writeWorkerHeartbeat(version: string): Promise<void> {
  const heartbeat = { at: new Date().toISOString(), version, queues: ALL_QUEUES }
  await withProducer((redis) =>
    redis.set(WORKER_HEARTBEAT_KEY, JSON.stringify(heartbeat), "EX", EXPIRES_AFTER_SECONDS),
  )
}
