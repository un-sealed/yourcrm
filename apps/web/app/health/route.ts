import { SESSION_COOKIE_NAME } from "@/lib/session"
import { CURRENT_USER_PATH } from "@/lib/session-expiry"
import { clientAddress } from "@/lib/server/client-address"
import { getWebSettings } from "@/lib/server/settings"

const API_CHECK_TIMEOUT_MS = 2_000

/** The API refuses tokens of less than 16 characters without looking, so it must not be shorter. */
const NOBODYS_SESSION = "health-check-nobody-has-this-session"

/**
 * `GET /health`: is the web server up, and does the API work, its database included? Answers 200
 * in both cases. Restarting the web server does not help when only the API is down, so a container
 * health check must not fail because of it.
 */
export async function GET(request: Request): Promise<Response> {
  const api = await apiWorks(request.headers)
  return Response.json(
    { status: api ? "ok" : "degraded", checks: { web: { ok: true }, api: { ok: api } } },
    { headers: { "cache-control": "no-store" } },
  )
}

/**
 * Asks what the sign-in guard asks, with a session that nobody has. The API has to look it up
 * before it can say 401, so that answer also means that its database works. Without a session it
 * says 401 during an outage too, and the home page then called everything fine while nobody could
 * sign in.
 *
 * Not the API's own `/health`. Where API_URL is the public address, the reverse proxy brings that
 * request back here, and every check would start the next one without end. `/api/*` always leads
 * to the API.
 */
async function apiWorks(headers: Headers): Promise<boolean> {
  const { API_URL, TRUSTED_PROXY_HOPS } = getWebSettings()
  // The home page asks for this too. Counted as this server's own, many visitors together would
  // use up one rate limit.
  const visitor = clientAddress(headers, TRUSTED_PROXY_HOPS)
  try {
    const answer = await fetch(`${API_URL}${CURRENT_USER_PATH}`, {
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${NOBODYS_SESSION}`,
        ...(visitor ? { "x-forwarded-for": visitor } : {}),
      },
      cache: "no-store",
      signal: AbortSignal.timeout(API_CHECK_TIMEOUT_MS),
    })
    return answer.ok || answer.status === 401
  } catch {
    return false
  }
}
