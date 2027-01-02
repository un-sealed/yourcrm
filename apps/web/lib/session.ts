import { cache } from "react"
import { cookies, headers } from "next/headers"
import { publicApiUrl } from "./env"
import { clientAddress } from "./server/client-address"
import { REQUESTED_PATH_HEADER } from "./server/request-headers"
import { getWebSettings } from "./server/settings"

/**
 * Who is asking, for server components (spec 04).
 *
 * The web app never touches the database: it hands the session cookie to the API and believes
 * the answer. This decides which page to show, nothing more. Every API route checks the session
 * again before it returns data.
 */

export const SESSION_COOKIE_NAME = "unsealed_crm_session"

/** Long enough for a busy API, short enough that nobody stares at an empty window. */
const SESSION_CHECK_TIMEOUT_MS = 8_000

/**
 * "Signed out" and "could not find out" need different pages: sending a signed-in person to the
 * sign-in form because the API is restarting looks like their account is gone.
 *
 * "unknown" means only the browser can tell, see `receivesSessionCookie`.
 */
export type SessionStatus = "signed_in" | "signed_out" | "unavailable" | "unknown"

/** Asks at most once per page view, however many components want to know. */
export const getSessionStatus = cache(async (): Promise<SessionStatus> => {
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value
  const settings = getWebSettings()
  if (!receivesSessionCookie(settings.APP_URL, publicApiUrl())) return "unknown"
  if (!token) return "signed_out"

  const visitor = clientAddress(await headers(), settings.TRUSTED_PROXY_HOPS)
  return checkSession(token, { apiUrl: settings.API_URL, clientAddress: visitor })
})

/**
 * Browsers keep the session cookie for the host that set it, whatever the port. An API published
 * on another host (NEXT_PUBLIC_API_URL) sets it there, and this server never gets to see it. Taking
 * that for "signed out" would send people back to the sign-in form right after they signed in.
 */
export function receivesSessionCookie(appUrl: string, publicApi: string): boolean {
  return publicApi === "" || new URL(publicApi).hostname === new URL(appUrl).hostname
}

export async function checkSession(
  token: string,
  options: {
    apiUrl: string
    /** Passed on so the API's rate limit counts the visitor, not this server. */
    clientAddress?: string
    fetch?: (url: string, init: RequestInit) => Promise<Response>
  },
): Promise<SessionStatus> {
  try {
    const answer = await (options.fetch ?? fetch)(`${options.apiUrl}/api/v1/auth/me`, {
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
        ...(options.clientAddress ? { "x-forwarded-for": options.clientAddress } : {}),
      },
      cache: "no-store",
      signal: AbortSignal.timeout(SESSION_CHECK_TIMEOUT_MS),
    })
    // Only a 401 says "no valid session". Anything else unexpected is trouble on our side.
    if (answer.status === 401) return "signed_out"
    return answer.ok ? "signed_in" : "unavailable"
  } catch {
    return "unavailable"
  }
}

/** Path and query the visitor asked for, as noted by `proxy.ts`. */
export async function requestedPath(): Promise<string | null> {
  return (await headers()).get(REQUESTED_PATH_HEADER)
}
