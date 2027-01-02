import { captureException, logger } from "@unsealed-crm/observability"
import { createRedis, type JobHandler, type JobSummary } from "@unsealed-crm/runtime"
import { ALL_QUEUES, JOBS, QueueNames, type QueueName } from "@unsealed-crm/workflows"
import { UnrecoverableError, Worker, type Job } from "bullmq"

/**
 * How many jobs of a queue run at the same time in one worker process. Each
 * queue has its own, so that a hundred slow AI answers do not hold up an email.
 */
const CONCURRENCY: Record<QueueName, number> = {
  [QueueNames.Events]: 10,
  [QueueNames.Automation]: 5,
  [QueueNames.Communications]: 5,
  [QueueNames.Webhooks]: 10,
  [QueueNames.Ai]: 2,
  [QueueNames.Default]: 5,
  [QueueNames.Maintenance]: 1,
}

/**
 * How a queue is worked on.
 *
 * `maxStalledCount` is how often a job may lose its worker, to a crash or a
 * full memory, before BullMQ gives it up. An event exists nowhere but in its
 * job, so giving up would lose it. All other work has a row in Postgres, and
 * the reconcilers bring it back.
 */
export function optionsFor(queue: QueueName) {
  return {
    concurrency: CONCURRENCY[queue],
    maxStalledCount: queue === QueueNames.Events ? 10 : 1,
  }
}

export type RunningWorker = {
  /** Jobs that are being worked on right now. */
  readonly activeJobs: number
  /** True when every queue is being listened to. */
  isHealthy(): boolean
  /** Take no new jobs and wait for the running ones. With `force`, do not wait. */
  close(force?: boolean): Promise<void>
}

/** One BullMQ worker per queue, running the given handlers. */
export function startWorker(handlers: readonly JobHandler[]): RunningWorker {
  const byName = new Map(handlers.map((handler) => [handler.definition.name, handler]))
  const missing = JOBS.filter((job) => !byName.has(job.name)).map((job) => job.name)
  if (missing.length > 0) throw new Error(`No handler for: ${missing.join(", ")}`)
  const unbound = handlers.filter((handler) => !handler.bound).map((h) => h.definition.name)
  if (unbound.length > 0) logger.warn("jobs_without_implementation", { jobs: unbound })

  let activeJobs = 0
  const connection = createRedis("worker")
  const workers = ALL_QUEUES.map((queue) => {
    const worker = new Worker(
      queue,
      async (job) => {
        activeJobs += 1
        try {
          return await runJob(byName.get(job.name), job)
        } finally {
          activeJobs -= 1
        }
      },
      { connection, ...optionsFor(queue) },
    )
    worker.on("failed", reportFailure)
    worker.on("stalled", (jobId) => logger.warn("job_stalled", { queue, jobId }))
    // BullMQ reconnects by itself, and the connection has said so already.
    worker.on("error", (error) => logger.debug("queue_worker_error", { queue, error }))
    return worker
  })

  return {
    get activeJobs() {
      return activeJobs
    },
    isHealthy: () => connection.status === "ready" && workers.every((worker) => worker.isRunning()),
    close: async (force = false) => {
      await Promise.all(workers.map((worker) => worker.close(force)))
    },
  }
}

async function runJob(handler: JobHandler | undefined, job: Job): Promise<JobSummary | void> {
  // A newer version of the product may have queued it. This one cannot do it.
  if (!handler) throw new UnrecoverableError(`unknown job '${job.name}'`)
  const startedAt = Date.now()
  const summary = await handler.run(job.data, {
    id: String(job.id),
    attempt: job.attemptsMade + 1,
    updatePayload: (payload) => job.updateData(payload),
  })
  // The repeating jobs usually find nothing. That is not worth a line.
  const isIdle =
    handler.definition.queue === QueueNames.Maintenance &&
    Object.values(summary ?? {}).every((value) => !value)
  logger[isIdle ? "debug" : "info"]("job_completed", {
    job: job.name,
    jobId: job.id,
    ...idsOf(job.data),
    ...summary,
    attempt: job.attemptsMade + 1,
    durationMs: Date.now() - startedAt,
  })
  return summary
}

/** Called after every failed try, also by BullMQ itself for a job that stalled too often. */
export function reportFailure(job: Job | undefined, error: Error): void {
  const attempts = job?.opts.attempts ?? 1
  const isFinal =
    !job || error instanceof UnrecoverableError || job.attemptsMade >= attempts || !!job.finishedOn
  const fields = {
    job: job?.name,
    jobId: job?.id,
    ...idsOf(job?.data),
    attempt: job?.attemptsMade,
    attempts,
  }
  if (isFinal) captureException(error, { msg: "job_failed", ...fields })
  else logger.warn("job_will_be_retried", { ...fields, error })
}

/** The ids of a payload, for the log. Never anything else of it. */
export function idsOf(data: unknown): Record<string, string> {
  if (typeof data !== "object" || data === null) return {}
  // An event brings its own envelope.
  const source = "event" in data && typeof data.event === "object" ? data.event : data
  return Object.fromEntries(
    Object.entries(source ?? {}).filter(
      (entry): entry is [string, string] => /Id$/.test(entry[0]) && typeof entry[1] === "string",
    ),
  )
}
