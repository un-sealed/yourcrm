import type { Context } from "hono"
import { getCookie } from "hono/cookie"
import { createMiddleware } from "hono/factory"
import { SESSION_COOKIE_NAME } from "@unsealed-crm/auth"
import { errorEnvelope } from "@unsealed-crm/validation"
import type { AppEnv } from "../hono-env"
import type { OriginCheck } from "../lib/origins"
import { PORTAL_SESSION_COOKIE_NAME } from "../routes/modules/portal"

/**
 * Blocks another website from acting with a visitor's cookie.
 *
 * Browsers attach cookies to requests whichever site started them. CORS only
 * hides the ANSWER from that site; the change would still be made. So a
 * request that carries a session cookie and can change something has to come
 * from an allowed origin.
 *
 * Requests without a cookie pass: API keys and bearer tokens are never
 * attached by a browser on its own. So do requests with a cookie but without
 * an `Origin`, which every current browser sends here. Those come from
 * scripts and servers, which nobody can trick into sending a cookie.
 */
export function blockCrossSite(isAllowed: OriginCheck) {
  return createMiddleware<AppEnv>(async (c, next) => {
    if (hasSessionCookie(c) && canChangeSomething(c) && !isFromAllowedSite(c, isAllowed)) {
      return c.json(
        errorEnvelope(
          "CROSS_SITE_REQUEST",
          "This request came from another website and was blocked.",
          c.get("requestId"),
        ),
        403,
      )
    }
    await next()
  })
}

function hasSessionCookie(c: Context): boolean {
  return Boolean(getCookie(c, SESSION_COOKIE_NAME) || getCookie(c, PORTAL_SESSION_COOKIE_NAME))
}

/** A WebSocket starts as a GET, but it is an open line in the visitor's name. */
function canChangeSomething(c: Context): boolean {
  if (c.req.header("upgrade")?.toLowerCase() === "websocket") return true
  return !["GET", "HEAD", "OPTIONS"].includes(c.req.method)
}

function isFromAllowedSite(c: Context, isAllowed: OriginCheck): boolean {
  const origin = c.req.header("origin")
  if (origin !== undefined) return isAllowed(origin)
  // Second opinion for a browser that leaves `Origin` out.
  const site = c.req.header("sec-fetch-site")
  return site === undefined || site === "same-origin" || site === "none"
}
