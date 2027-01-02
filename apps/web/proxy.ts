import { newReference } from "@/lib/reference"
import { NextResponse, type NextRequest } from "next/server"
import { publicApiUrl } from "@/lib/env"
import { clientAddress, PEER_ADDRESS_HEADER } from "@/lib/server/client-address"
import { createNonce, securityHeaders } from "@/lib/server/security-headers"
import { getWebSettings } from "@/lib/server/settings"
import {
  NONCE_HEADER,
  PAGE_REFERENCE_HEADER,
  REQUESTED_PATH_HEADER,
} from "@/lib/server/request-headers"

/**
 * Runs before every page:
 *
 * - gives the page its Content-Security-Policy with a nonce of its own. Next reads the nonce
 *   from the request header and puts it on the scripts it writes;
 * - tells the page which address was asked for. A layout cannot find that out by itself, and the
 *   sign-in guard needs it to bring people back after signing in.
 *
 * It also passes websockets on to the API, which a route handler cannot do. Ordinary `/api/*`
 * requests do not come through here: Next would copy up to 10 MB of each body into memory first.
 */
export function proxy(request: NextRequest): NextResponse {
  const settings = getWebSettings()
  const { pathname, search } = request.nextUrl

  if (pathname.startsWith("/api/")) {
    const headers = new Headers(request.headers)
    // The API counts its rate limits per visitor and believes what this server says about who that
    // is, so nothing the visitor wrote there may pass.
    const visitor = clientAddress(headers, settings.TRUSTED_PROXY_HOPS)
    if (visitor) headers.set("x-forwarded-for", visitor)
    else headers.delete("x-forwarded-for")
    headers.delete(PEER_ADDRESS_HEADER)
    return NextResponse.rewrite(new URL(pathname + search, settings.API_URL), {
      request: { headers },
    })
  }

  const nonce = createNonce()
  const security = securityHeaders({
    path: pathname,
    nonce,
    settings,
    publicApiUrl: publicApiUrl(),
    development: process.env.NODE_ENV === "development",
  })

  const headers = new Headers(request.headers)
  headers.set("content-security-policy", security["content-security-policy"]!)
  headers.set(NONCE_HEADER, nonce)
  headers.set(REQUESTED_PATH_HEADER, pathname + search)
  headers.set(PAGE_REFERENCE_HEADER, newReference())

  const response = NextResponse.next({ request: { headers } })
  for (const [name, value] of Object.entries(security)) response.headers.set(name, value)
  return response
}

export const config = {
  matcher: [
    // Real handshakes only, which need both headers. With `Upgrade` alone it is an ordinary request
    // and belongs to the route handler, like any other.
    {
      source: "/api/:path*",
      has: [
        { type: "header", key: "connection", value: "(?:.*,)?\\s*[Uu]pgrade\\s*(?:,.*)?" },
        { type: "header", key: "upgrade", value: "[Ww]eb[Ss]ocket" },
      ],
    },
    // Pages only. The service worker must stay out: under this policy it could not load its
    // own helper script.
    "/((?!api/|mcp$|_next/|icons/|brand/|sw\\.js|sw-cache-policy\\.js|offline\\.html|manifest\\.webmanifest).*)",
  ],
}
