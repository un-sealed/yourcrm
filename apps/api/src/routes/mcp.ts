import { Hono, type Context } from "hono"
import { cors } from "hono/cors"
import { looksLikePublicApiKey } from "@unsealed-crm/crm/src/api-webhooks"
import { handleMcpRequest, mcpErrorResponse, type McpRuntime } from "@unsealed-crm/mcp"
import { captureException, logger } from "@unsealed-crm/observability"
import type { AppEnv } from "../hono-env"
import { checkApiKey, nameKeyInAudit, type PublicApiKeyAuthDeps } from "../lib/api-key-auth"
import { bearerTokenFrom } from "../lib/bearer"
import { rateLimitAddressOf } from "../lib/client-ip"
import { createMcpRuntime } from "../lib/mcp-runtime"
import type { OriginCheck } from "../lib/origins"
import { createRateLimiter } from "../lib/rate-limit"
import { DEFAULT_BODY_LIMIT } from "../middleware/body-limit"
import { refusedValueCode } from "../middleware/errors"

/**
 * `/mcp`: the address for AI assistants outside the product (spec 39-mcp).
 *
 * This file answers who may come in. What they can do once inside is
 * `packages/mcp`, and how that reaches the CRM is `lib/mcp-runtime.ts`.
 *
 *  - Only an API key signs in. The session cookie is not even looked at: a
 *    browser attaches it by itself, and no website may drive an assistant in a
 *    visitor's name.
 *  - The protocol requires a check of `Origin`. Programs do not send one; a
 *    website does, and has to be on the same list as for the rest of the API.
 *  - Refusals use the protocol's own format, because clients show its message
 *    to the person who set them up.
 */

export type McpRouteDeps = {
  isAllowedOrigin: OriginCheck
  apiKeys: PublicApiKeyAuthDeps
  /** A stand-in for the real CRM, for tests. */
  runtime?: McpRuntime
}

const WHERE_TO_GET_ONE = "You can create one in Unsealed CRM, on the page API & webhooks."

export function mcpRoutes({ isAllowedOrigin, apiKeys, runtime }: McpRouteDeps) {
  const app = new Hono<AppEnv>()
  // The same budget per address as `/api`, whichever of the two is called.
  const perAddress = createRateLimiter("global")
  // Made on first use: building the routes must not touch the database.
  let crm = runtime

  app.use(
    "*",
    cors({
      origin: (origin) => (isAllowedOrigin(origin) ? origin : null),
      allowMethods: ["POST"],
      allowHeaders: ["content-type", "authorization", "mcp-protocol-version", "x-request-id"],
      exposeHeaders: ["x-request-id", "retry-after", "www-authenticate"],
    }),
  )

  app.all("/", async (c) => {
    const origin = c.req.header("origin")
    if (origin !== undefined && !isAllowedOrigin(origin)) {
      return refuse(c, 403, "CROSS_SITE_REQUEST", "This website may not connect to Unsealed CRM.")
    }
    const visitor = await perAddress.consume(rateLimitAddressOf(c))
    if (!visitor.allowed) return tooMany(c, visitor.retryAfterMs)

    const requestId = c.get("requestId")
    const respond = (resolveCaller: Parameters<typeof handleMcpRequest>[1]["resolveCaller"]) =>
      handleMcpRequest(c.req.raw, {
        runtime: (crm ??= createMcpRuntime()),
        resolveCaller,
        maxBodyBytes: DEFAULT_BODY_LIMIT,
        onFault: (err, { tool }) => {
          const refused = refusedValueCode(err)
          if (refused) {
            logger.warn("value_refused", { requestId, tool, code: refused })
            return {
              code: "BAD_REQUEST",
              message: "One of the values is not valid, for example an id that is not an id.",
            }
          }
          captureException(err, { msg: "mcp_call_failed", requestId, tool })
        },
      })
    // Answered without a key: it only says that this is not a web page.
    if (c.req.method !== "POST") {
      return respond(() => ({ session: null, correlationId: requestId, clientId: "" }))
    }

    const token = bearerTokenFrom(c.req.header("authorization"))
    if (!token) {
      return unauthorized(c, `An API key is missing. ${WHERE_TO_GET_ONE}`)
    }
    const check = looksLikePublicApiKey(token)
      ? await checkApiKey(token, apiKeys, requestId)
      : ({ outcome: "refused" } as const)
    switch (check.outcome) {
      case "refused":
        return unauthorized(
          c,
          `This API key does not work. It may be mistyped, revoked or expired. ${WHERE_TO_GET_ONE}`,
          "invalid_token",
        )
      case "limited":
        return tooMany(c, check.retryAfterMs)
      case "unavailable":
        return unavailable(c)
      case "accepted":
        return nameKeyInAudit(check.key, () =>
          respond(() => ({
            session: check.session,
            correlationId: requestId,
            clientId: check.key.id,
            clientName: check.key.name,
          })),
        )
    }
  })

  app.onError((err, c) => {
    captureException(err, { msg: "mcp_request_failed", requestId: c.get("requestId") })
    return refuse(
      c,
      500,
      "INTERNAL_ERROR",
      "Something went wrong in Unsealed CRM. Try again in a moment.",
    )
  })

  return app
}

function refuse(
  c: Context<AppEnv>,
  status: number,
  code: string,
  message: string,
  headers?: Record<string, string>,
): Response {
  return mcpErrorResponse(status, message, {
    headers,
    data: { code, requestId: c.get("requestId") },
  })
}

function unauthorized(c: Context<AppEnv>, message: string, error?: string): Response {
  const challenge = `Bearer realm="Unsealed CRM"${error ? `, error="${error}"` : ""}`
  return refuse(c, 401, "UNAUTHORIZED", message, { "www-authenticate": challenge })
}

function tooMany(c: Context<AppEnv>, retryAfterMs: number): Response {
  const seconds = String(Math.ceil(retryAfterMs / 1000))
  return refuse(
    c,
    429,
    "RATE_LIMITED",
    `Too many requests in a short time. Wait ${seconds} seconds, then continue.`,
    { "retry-after": seconds },
  )
}

function unavailable(c: Context<AppEnv>): Response {
  return refuse(
    c,
    503,
    "SERVICE_UNAVAILABLE",
    "Unsealed CRM is temporarily unavailable. Try again in a moment.",
  )
}
