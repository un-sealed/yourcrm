import { logger } from "@unsealed-crm/observability"
import type { JobDefinition, QueueName } from "@unsealed-crm/workflows"
import { Queue, type JobsOptions } from "bullmq"
import type { Redis } from "ioredis"
import { createRedis } from "./redis"

/** The longest anybody waits for Redis, and how long we then go without it. */
const TIMEOUT_MS = 1_000
const PAUSE_MS = 5_000

const queues = new Map<QueueName, Queue>()
let producer: { redis: Redis; connected: Promise<unknown> } | null = null
let pausedUntil = 0

export type EnqueueOptions = {
  /** Not before this moment. */
  runAt?: Date
  /**
   * For work that was queued before and got lost. BullMQ silently ignores a
   * job whose id it still keeps, for example because it failed, so the id gets
   * the current minute added.
   */
  again?: boolean
}

/**
 * Put a job into its queue. Returns whether it is there.
 *
 * It does not throw when Redis is away, and answers within about a second. The
 * row in Postgres that the job is about says what still has to be done, and
 * the reconcilers find it, so the caller has nothing to repair. A payload that
 * does not fit its schema is a mistake in our code and does throw.
 */
export async function enqueueJob<TPayload>(
  definition: JobDefinition<TPayload>,
  payload: TPayload,
  options: EnqueueOptions = {},
): Promise<boolean> {
  const data = definition.schema.parse(payload)
  const jobOptions = jobOptionsFor(definition, data, options)
  try {
    await withProducer(() => getQueue(definition.queue).add(definition.name, data, jobOptions))
    return true
  } catch (err) {
    logger.warn("job_not_queued", { job: definition.name, jobId: jobOptions.jobId, error: err })
    return false
  }
}

/** Our job definition in the words of BullMQ. */
export function jobOptionsFor<TPayload>(
  { jobId, options: { attempts, backoff } }: JobDefinition<TPayload>,
  payload: TPayload,
  { again = false, runAt }: EnqueueOptions = {},
  now = Date.now(),
): JobsOptions {
  const id = jobId(payload)
  return {
    jobId: again ? `${id}.${Math.floor(now / 60_000)}` : id,
    attempts,
    backoff: { type: backoff.type, delay: backoff.delayMs },
    ...(runAt ? { delay: Math.max(0, runAt.getTime() - now) } : {}),
  }
}

/** For the scheduler and for tests. Everybody else uses `enqueueJob()`. */
export function getQueue(name: QueueName): Queue {
  const existing = queues.get(name)
  if (existing) return existing
  const queue = new Queue(name, {
    connection: producerConnection().redis,
    defaultJobOptions: {
      // A finished job that is kept would block its id: see `again` above.
      removeOnComplete: true,
      // Kept for a week so that somebody can look at them.
      removeOnFail: { age: 7 * 24 * 60 * 60, count: 1_000 },
    },
  })
  // The connection has reported it already, and without a listener an `error`
  // event ends the process.
  queue.on("error", () => undefined)
  queues.set(name, queue)
  return queue
}

/**
 * Run a command on the producer connection, or fail fast.
 *
 * A Redis that is down is known to be down, and costs nothing. One that takes
 * commands and does not answer costs the first caller a second. After that
 * nobody tries for a while, or every request would pay that second.
 */
export async function withProducer<T>(run: (redis: Redis) => Promise<T>): Promise<T> {
  const { redis, connected } = producerConnection()
  if (Date.now() < pausedUntil) throw new Error("Redis did not answer a moment ago")
  if (redis.status !== "ready") await Promise.race([connected, Bun.sleep(TIMEOUT_MS)])
  if (redis.status !== "ready") throw new Error(`Redis is not connected (${redis.status})`)

  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      pausedUntil = Date.now() + PAUSE_MS
      reject(new Error(`Redis did not answer within ${TIMEOUT_MS} ms`))
    }, TIMEOUT_MS)
  })
  const work = run(redis)
  // It may still fail after the timeout, when nobody is waiting for it.
  work.catch(() => undefined)
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer))
}

function producerConnection() {
  if (!producer) {
    const redis = createRedis("producer")
    // Only the first attempt is worth waiting for. Settles either way.
    const connected = new Promise<void>((resolve) => {
      redis.once("ready", resolve)
      redis.once("close", resolve)
    })
    producer = { redis, connected }
  }
  return producer
}

/** Call it before `closeAllRedis()`. */
export async function closeQueues(): Promise<void> {
  const all = [...queues.values()]
  queues.clear()
  producer = null
  pausedUntil = 0
  await Promise.all(all.map((queue) => queue.close().catch(() => undefined)))
}
