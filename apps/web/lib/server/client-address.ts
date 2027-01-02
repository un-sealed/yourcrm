import { Server, type IncomingMessage } from "node:http"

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
  // The one place every request passes before Next sees it, websocket handshakes included. Node's
  // `diagnostics_channel` leaves those out, and Bun announces nothing there.
  const { emit } = Server.prototype
  Server.prototype.emit = function (this: Server, event: string, ...args: unknown[]) {
    if (event === "request" || event === "upgrade") {
      const { headers, socket } = args[0] as IncomingMessage
      headers[PEER_ADDRESS_HEADER] = socket.remoteAddress ?? ""
    }
    return Reflect.apply(emit, this, [event, ...args])
  } as typeof emit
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
  const reported = (headers.get("x-forwarded-for") ?? "").split(",").filter((entry) => entry.trim())
  // Empty for a caller that hung up at once. It still has to take its place: without it the count
  // would be off by one and land on an address the caller made up, to use up somebody else's limit.
  const chain = [...reported, headers.get(PEER_ADDRESS_HEADER) ?? ""]
  const address = chain[Math.max(0, chain.length - 1 - trustedProxyHops)] ?? ""
  // `::ffff:10.0.0.1` is the same machine as `10.0.0.1`; keep one spelling per visitor.
  return address.trim().replace(/^::ffff:/i, "") || undefined
}
