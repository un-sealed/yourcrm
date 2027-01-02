import { subscribe } from "node:diagnostics_channel"
import type { IncomingMessage } from "node:http"

/**
 * The visitor's network address, for the API's rate limits.
 *
 * The API only sees this server as its caller, so it has to be told who is behind a request.
 * `X-Forwarded-For` alone cannot be trusted: anyone can send one. Only the address of the
 * machine that opened the connection is certain, and Next does not expose it, so it is noted
 * here as each request arrives.
 */

/** Written by this server on every request; a value sent by the visitor is overwritten. */
export const PEER_ADDRESS_HEADER = "x-unsealed-peer-address"

/** Called once at start-up from `instrumentation.ts`. */
export function recordPeerAddresses(): void {
  subscribe("http.server.request.start", (message) => {
    const { request } = message as { request: IncomingMessage }
    request.headers[PEER_ADDRESS_HEADER] = request.socket.remoteAddress ?? ""
  })
}

/**
 * Picks the visitor out of the chain "visitor, proxy, proxy, caller".
 *
 * Every proxy appends the address it was called from, so counting from the right skips exactly
 * the proxies we run ourselves. Whatever a visitor invented sits further left and is never used.
 */
export function clientAddress(
  headers: Pick<Headers, "get">,
  trustedProxyHops: number,
): string | undefined {
  const chain = (headers.get("x-forwarded-for") ?? "").split(",")
  chain.push(headers.get(PEER_ADDRESS_HEADER) ?? "")
  // `::ffff:10.0.0.1` is the same machine as `10.0.0.1`; keep one spelling per visitor.
  const known = chain.map((entry) => entry.trim().replace(/^::ffff:/i, "")).filter(Boolean)
  return known[Math.max(0, known.length - 1 - trustedProxyHops)]
}
