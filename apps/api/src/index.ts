import { websocket } from "hono/bun"
import { isLoopbackUrl, type Env } from "@unsealed-crm/config"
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
  subscribeRealtime,
} from "@unsealed-crm/runtime"
import { createApp } from "./app"
import { getEnv } from "./env"
import { closeRedis, connectRedis } from "./lib/redis"
import { publishToChannel, userChannel } from "./realtime/hub"

initObservability({ service: "api" })

// Fail fast on invalid environment (never boot with bad/missing secrets).
const env = validEnvOrExit()

// Everything that reacts to events runs in the worker, so here they are only
// sent on. Nothing else subscribes to this bus.
attachEventPublisher(getEventBus())
attachRealtimePublisher(getEventBus())
// What any process has to tell a person goes to the connections they have here.
const stopRealtime = subscribeRealtime(({ workspaceId, userId, message }) =>
  publishToChannel(userChannel(workspaceId, userId), message),
)

// Before the first request, so that it is already counted in Redis.
await connectRedis(env.REDIS_URL)

const app = createApp()
const server = Bun.serve({
  port: env.API_PORT,
  fetch: app.fetch,
  // `websocket` (from `hono/bun`) is the lifecycle handler `upgradeWebSocket`
  // needs at the Bun.serve level — required for `GET /api/v1/notifications/ws`.
  websocket,
  // Bun drops a connection that is silent for 10 seconds by default, also
  // while we are still working on the answer. AI answers can take longer
  // than that to start. This is the highest value it accepts.
  idleTimeout: 255,
  error(err) {
    captureException(err, { msg: "server_error" })
    return Response.json(
      { error: { code: "INTERNAL_ERROR", message: "Internal server error" } },
      { status: 500 },
    )
  },
})

const shutdown = createShutdown({
  server,
  close: {
    realtime: stopRealtime,
    queues: closeQueues,
    queueRedis: closeAllRedis,
    redis: closeRedis,
    mailer: async () => closeMailer(),
    database: closeDb,
  },
})
process.on("SIGTERM", () => void shutdown("SIGTERM"))
process.on("SIGINT", () => void shutdown("SIGINT"))

// One forgotten `await` must not take down everybody else's requests.
process.on("unhandledRejection", (reason) => {
  captureException(reason, { msg: "unhandled_rejection" })
})
// This one leaves the process in an unknown state: finish what is running,
// then let the supervisor start a fresh one.
process.on("uncaughtException", (err) => {
  captureException(err, { msg: "uncaught_exception", fatal: true })
  void shutdown("uncaughtException", 1)
})

logger.info("api_started", { port: server.port, environment: env.NODE_ENV })
if (env.NODE_ENV !== "production" && !isLoopbackUrl(env.APP_URL)) {
  logger.warn("not_in_production_mode", {
    hint: "APP_URL is a public address, but the production safety checks are off. Set NODE_ENV=production.",
  })
}

/** The list of problems is for a person reading a terminal, so no JSON. */
function validEnvOrExit(): Env {
  try {
    return getEnv()
  } catch (err) {
    console.error(err instanceof Error ? err.message : err)
    process.exit(1)
  }
}
