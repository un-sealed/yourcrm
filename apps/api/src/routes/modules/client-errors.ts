import { zValidator } from "../../lib/validator"
import { captureException } from "@unsealed-crm/observability"
import { errorEnvelope, validationDetails } from "@unsealed-crm/validation"
import { Hono } from "hono"
import { z } from "zod"
import type { AppEnv } from "../../hono-env"
import { rateLimitAddressOf } from "../../lib/client-ip"
import { createRateLimiter, tooManyRequests } from "../../lib/rate-limit"
import { limitBody } from "../../middleware/body-limit"
import { zodToJsonSchema } from "../../openapi/zod-to-json-schema"

/**
 * Browser crash reports. The web app posts here so that its errors end up in
 * the same place as the server's, without giving every browser the error
 * tracker's address.
 *
 * Open to signed-out visitors, because the login page can crash too. That
 * makes every field untrusted, and it is why nothing says who the visitor
 * was: no user, no address, no browser details. `captureException` scrubs
 * the texts on top of that.
 *
 * Callers should send the report WITHOUT cookies (`credentials: "omit"`):
 * it then needs no session lookup and arrives during a database outage too.
 */

export const basePath = "/client-errors"

const MAX_REPORT_BYTES = 32 * 1024

export const clientErrorSchema = z.object({
  message: z.string().trim().min(1).max(4_000),
  /** The error's class, such as `TypeError`. */
  name: z.string().trim().max(100).optional(),
  stack: z.string().max(20_000).optional(),
  /** React's component stack, when an error boundary caught it. */
  componentStack: z.string().max(10_000).optional(),
  /** Page address. Only the path is kept. */
  path: z.string().max(2_000).optional(),
  /** Build of the web app that crashed. */
  release: z.string().trim().max(100).optional(),
})

export function createRoutes() {
  const app = new Hono<AppEnv>()
  const perAddress = createRateLimiter("clientErrorIp")
  const total = createRateLimiter("clientErrorTotal")

  app.post(
    "/",
    limitBody(MAX_REPORT_BYTES),
    async (c, next) => {
      // The caller's own budget first: one that used it up must not go on
      // eating into everybody's.
      for (const budget of [
        () => perAddress.consume(rateLimitAddressOf(c)),
        () => total.consume("everyone"),
      ]) {
        const { allowed, retryAfterMs } = await budget()
        if (!allowed) return tooManyRequests(c, retryAfterMs)
      }
      await next()
    },
    zValidator("json", clientErrorSchema, (result, c) => {
      if (!result.success) {
        return c.json(
          errorEnvelope(
            "VALIDATION_ERROR",
            "Invalid request body",
            (c.get as (key: string) => string | undefined)("requestId"),
            validationDetails(result.error),
          ),
          400,
        )
      }
    }),
    (c) => {
      const { message, name, stack, componentStack, path, release } = c.req.valid("json")
      const error = new Error(message)
      error.name = name || "Error"
      error.stack = stack ?? ""
      captureException(error, {
        msg: "client_error",
        untrusted: true,
        source: "web",
        requestId: c.get("requestId"),
        path: path ? pathOnly(path) : undefined,
        componentStack,
        webRelease: release,
      })
      return c.json({ data: { received: true } }, 202)
    },
  )

  return app
}

/** `https://app/reset?token=x#y` and `/reset?token=x#y` both become `/reset`. */
function pathOnly(address: string): string {
  return address.replace(/^https?:\/\/[^/]*/i, "").replace(/[?#].*$/s, "") || "/"
}

export const openApiPaths = {
  "/api/v1/client-errors": {
    post: {
      summary: "Report a crash in the web app (no session needed)",
      operationId: "clientErrorReport",
      requestBody: {
        content: { "application/json": { schema: zodToJsonSchema(clientErrorSchema) } },
      },
    },
  },
}
