import { subscribe } from "node:diagnostics_channel"
import type { IncomingMessage, Server } from "node:http"
import type { Socket } from "node:net"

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
    notePeer((message as { request: IncomingMessage }).request)
  })
  // Node announces every request there except websocket handshakes. Those only reach the server's
  // own "upgrade" listeners, so ours has to run before the one Next answers them with. The first
  // connection is the earliest moment the server can be found from here.
  const known = new WeakSet<Server>()
  subscribe("net.server.socket", (message) => {
    const { server } = (message as { socket: Socket & { server?: Server } }).socket
    // Without a listener Node treats a handshake as an ordinary request; adding one would end that.
    if (!server || known.has(server) || server.listenerCount("upgrade") === 0) return
    known.add(server)
    server.prependListener("upgrade", notePeer)
  })
}

function notePeer(request: IncomingMessage): void {
  request.headers[PEER_ADDRESS_HEADER] = request.socket.remoteAddress ?? ""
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
