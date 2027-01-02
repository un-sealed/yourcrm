import { Hono } from "hono"
import { cors } from "hono/cors"
import type { AuthStore } from "@unsealed-crm/auth"
import { getDb } from "@unsealed-crm/database"
import {
  findWorkspaceRecordVisibility,
  listMembershipsForUser,
} from "@unsealed-crm/database/src/schema/auth"
import type { AppEnv } from "./hono-env"
import { getEnv } from "./env"
import {
  limitToCreator,
  publicApiKeyAuth,
  type PublicApiKeyAuthDeps,
  type PublicApiKeyResolver,
  type WorkspaceRoleLookup,
} from "./lib/api-key-auth"
import { createOriginCheck } from "./lib/origins"
import { createRateLimiter } from "./lib/rate-limit"
import { auth, denyApiKeys, requireConfirmedEmail, WORKSPACE_HEADER } from "./middleware/auth"
import { bodyLimits } from "./middleware/body-limit"
import { clientIp } from "./middleware/client-ip"
import { blockCrossSite } from "./middleware/cross-site"
import { internalError, notFound } from "./middleware/errors"
import { logger } from "./middleware/logger"
import { rateLimitByIp } from "./middleware/rate-limit"
import { requestId } from "./middleware/request-id"
import { secureHeaders } from "./middleware/secure-headers"
import {
  createReadiness,
  healthRoutes,
  metricsMiddleware,
  metricsRoutes,
  readyRoutes,
  type ReadinessProbes,
} from "./routes/health"
import { mcpRoutes, type McpRouteDeps } from "./routes/mcp"
import { resolvePublicApiKey } from "./routes/modules/api-webhooks"
import { openApiRoutes } from "./routes/openapi"
import { v1Routes } from "./routes/v1"

/** Stand-ins for everything that needs a live service, for tests. */
export type AppDeps = {
  authStore?: AuthStore
  resolveApiKey?: PublicApiKeyResolver
  readinessProbes?: ReadinessProbes
  mcpRuntime?: McpRouteDeps["runtime"]
  mailDelivers?: () => boolean
}

/**
 * What a person keeps to themselves, or has to decide themselves. A key acts
 * for whoever made it, so without this a read-only key handed to another
 * company could read its maker's notifications and chats with Wax, or
 * approve what an AI agent wants to do.
 */
const PERSONAL_PATHS = [
  "/api/v1/notifications/*",
  "/api/v1/ai/conversations/*",
  "/api/v1/ai/chat/*",
  "/api/v1/ai/governance/*",
]

/**
 * What sends email to people outside the workspace, now or later. Invitations
 * have the same guard in their own module.
 */
export const EXTERNAL_MAIL_PATHS = [
  "/api/v1/email/messages",
  "/api/v1/marketing/campaigns/:id/send",
  "/api/v1/marketing/campaigns/:id/schedule",
  "/api/v1/sequences/:id/status",
  "/api/v1/sequences/:id/enrollments",
  "/api/v1/sequences/enrollments/:enrollmentId/resume",
]

/**
 * What goes on working when an account changes hands. Anybody can sign up with
 * somebody else's address. Its owner takes the account over with a new
 * password, and that ends every session. But a key, a webhook or a connected
 * mailbox of the stranger would stay, and read along from then on. So there
 * can be none before the address is confirmed.
 */
export const LASTING_ACCESS_PATHS = [
  "/api/v1/api-webhooks/keys",
  "/api/v1/api-webhooks/subscriptions",
  "/api/v1/integrations",
  "/api/v1/integrations/:id/credentials",
]

/** The same memberships a signed-in session gets its role from. */
const currentRoleOf: WorkspaceRoleLookup = async (workspaceId, userId) => {
  const memberships = await listMembershipsForUser(getDb(), userId)
  const membership = memberships.find((m) => m.workspaceId === workspaceId)
  return membership ? (membership.role ?? "viewer") : null
}

export function createApp(deps: AppDeps = {}) {
  const app = new Hono<AppEnv>()
  const env = getEnv()
  const isAllowedOrigin = createOriginCheck(env)

  const apiKeys: PublicApiKeyAuthDeps = {
    resolve: deps.resolveApiKey ?? limitToCreator(resolvePublicApiKey, currentRoleOf),
    limiter: createRateLimiter("apiKey"),
    loadRecordVisibility: deps.resolveApiKey
      ? undefined
      : (workspaceId) => findWorkspaceRecordVisibility(getDb(), workspaceId),
  }

  // Order matters. First what every answer needs, errors included.
  app.use("*", requestId())
  app.use("*", clientIp(env.TRUSTED_PROXY_HOPS))
  app.use("*", logger())
  // Observability: counts request count/duration by route+status for /metrics.
  app.use("*", metricsMiddleware())
  app.use("*", secureHeaders(env.APP_URL))

  // For AI assistants outside the product. Brings its own checks, because none
  // of what follows fits: no cookies, no credentials across origins.
  app.route("/mcp", mcpRoutes({ isAllowedOrigin, apiKeys, runtime: deps.mcpRuntime }))

  app.use(
    "*",
    cors({
      origin: (origin) => (isAllowedOrigin(origin) ? origin : null),
      // Auth uses an httpOnly session cookie, so the browser sends the login
      // request with credentials: "include". Without this the preflight is
      // rejected and every authenticated call fails cross-origin, even though
      // the allowlist above matches. Unit tests never catch it — they are not
      // cross-origin.
      credentials: true,
      allowMethods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
      allowHeaders: ["content-type", "authorization", "x-request-id", WORKSPACE_HEADER],
      exposeHeaders: ["x-request-id", "retry-after"],
    }),
  )

  // Outside the limits below, so monitoring works while they are being hit.
  const readiness = createReadiness(deps.readinessProbes)
  app.route("/health", healthRoutes())
  app.route("/ready", readyRoutes(readiness))
  app.route("/metrics", metricsRoutes(readiness))

  // Then the cheap refusals, before anything asks the database.
  app.use("/api/*", rateLimitByIp(createRateLimiter("global")))
  app.use("/api/*", blockCrossSite(isAllowedOrigin))
  app.use("/api/*", bodyLimits())

  app.use("/api/*", auth(deps.authStore))
  app.use("/api/*", publicApiKeyAuth(apiKeys))
  for (const path of PERSONAL_PATHS) app.use(path, denyApiKeys())
  for (const path of [...EXTERNAL_MAIL_PATHS, ...LASTING_ACCESS_PATHS]) {
    app.use(path, requireConfirmedEmail(deps.mailDelivers))
  }

  app.route("/api/v1", v1Routes())
  app.route("/", openApiRoutes())

  app.notFound((c) => notFound(c))
  app.onError((err, c) => internalError(c, err))

  return app
}

export type App = ReturnType<typeof createApp>
