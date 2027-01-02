import { loadEnv, type Env } from "@unsealed-crm/config"
import { closeDb } from "@unsealed-crm/database"
import { getEventBus } from "@unsealed-crm/events"
import { closeMailer } from "@unsealed-crm/mailer"
import { captureException, initObservability, logger } from "@unsealed-crm/observability"
import {
  attachEventPublisher,
  attachRealtimePublisher,
  closeAllRedis,
  closeQueues,
  createShutdown,
  ensureSchedules,
  isShuttingDown,
  jobHandlers,
  WORKER_HEARTBEAT_EVERY_MS,
  writeWorkerHeartbeat,
} from "@unsealed-crm/runtime"
import { startHealthServer } from "./health"
import { startWorker } from "./worker"

/** Time to wait for Redis before saying what is probably wrong. */
const REDIS_HINT_AFTER_MS = 3_000

/**
 * The whole worker process. `index.ts` is only the entry point, so that a test
 * can start the real thing with a service of its own.
 */
export function runWorker(): void {
  initObservability({ service: "worker" })
  const env = validEnvOrExit()

  // What a job does causes events too, and they take the same path.
  attachEventPublisher(getEventBus())
  attachRealtimePublisher(getEventBus())

  const worker = startWorker(jobHandlers)
  const health = startHealthServer(env.WORKER_HEALTH_PORT, worker, isShuttingDown)

  const version = env.RELEASE_VERSION ?? "0.1.0"
  const keepAlive = async () => {
    if (!worker.isHealthy()) return
    await writeWorkerHeartbeat(version)
    // Again and again, because a Redis that lost its data lost them too.
    await ensureSchedules()
  }
  const beat = () =>
    void keepAlive().catch((error) => logger.warn("worker_heartbeat_failed", { error }))
  const heartbeat = setInterval(beat, WORKER_HEARTBEAT_EVERY_MS)
  const firstBeat = setInterval(() => {
    if (!worker.isHealthy()) return
    clearInterval(firstBeat)
    clearTimeout(hint)
    logger.info("worker_ready", { healthPort: health.port })
    beat()
  }, 100)
  const hint = setTimeout(() => {
    logger.warn("worker_waiting_for_redis", {
      hint: "Background work starts when Redis answers. Is it running, and is REDIS_URL right? In development: docker compose up -d redis",
    })
  }, REDIS_HINT_AFTER_MS)

  const shutdown = createShutdown({
    server: {
      get pendingRequests() {
        return worker.activeJobs
      },
      stop: (force) => worker.close(force),
    },
    close: {
      timers: async () => {
        clearInterval(heartbeat)
        clearInterval(firstBeat)
        clearTimeout(hint)
      },
      health: () => health.stop(true),
      queues: closeQueues,
      redis: closeAllRedis,
      mailer: async () => closeMailer(),
      database: closeDb,
    },
  })
  process.on("SIGTERM", () => void shutdown("SIGTERM"))
  process.on("SIGINT", () => void shutdown("SIGINT"))

  // One forgotten `await` must not take down every other job.
  process.on("unhandledRejection", (reason) => {
    captureException(reason, { msg: "unhandled_rejection" })
  })
  process.on("uncaughtException", (err) => {
    captureException(err, { msg: "uncaught_exception", fatal: true })
    void shutdown("uncaughtException", 1)
  })

  logger.info("worker_started", { environment: env.NODE_ENV })
}

/** The list of problems is for a person reading a terminal, so no JSON. */
function validEnvOrExit(): Env {
  try {
    return loadEnv()
  } catch (err) {
    console.error(err instanceof Error ? err.message : err)
    process.exit(1)
  }
}
