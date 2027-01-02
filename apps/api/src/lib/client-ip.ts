import { isIP } from "node:net"
import type { Context } from "hono"
import { getConnInfo } from "hono/bun"

/**
 * Who is calling, as far as that can be trusted.
 *
 * `X-Forwarded-For` is a list each proxy appends to: `<whatever the caller
 * wrote>, <what proxy 1 saw>, <what proxy 2 saw>`. Only the entries our own
 * proxies added are true, so count them from the RIGHT. Everything further
 * left came from the caller, who may have invented it to dodge a limit.
 *
 * `trustedHops` is the number of proxies that append to the header. With 0
 * there is none, and the header is ignored altogether.
 */
export function resolveClientIp(
  socketAddress: string | undefined,
  forwardedFor: string | undefined,
  trustedHops: number,
): string | undefined {
  const entries = trustedHops > 0 && forwardedFor ? forwardedFor.split(",") : []
  // A list shorter than expected was written by our proxies alone.
  const entry = entries[Math.max(0, entries.length - trustedHops)]
  return parseIp(entry) ?? parseIp(socketAddress)
}

/** One spelling per address, or undefined for text that is not an address. */
function parseIp(value: string | undefined): string | undefined {
  const text = value?.trim().toLowerCase() ?? ""
  const withoutPort =
    /^\[(.+)\](?::\d+)?$/.exec(text)?.[1] ?? /^(\d+(?:\.\d+){3}):\d+$/.exec(text)?.[1] ?? text
  const ip = withoutPort
    .replace(/%.*$/, "") // the network card of a link-local address
    .replace(/^::ffff:(?=\d+\.)/, "") // IPv4 as seen by a dual-stack socket
  return isIP(ip) ? ip : undefined
}

/** The address on the other end of the connection. Absent in unit tests. */
export function socketAddressOf(c: Context): string | undefined {
  try {
    return getConnInfo(c).remote.address
  } catch {
    return undefined
  }
}

/**
 * The caller's address, as the `clientIp` middleware resolved it. `unknown`
 * in unit tests, and for a caller that hung up before we could ask.
 */
export function clientIpOf(c: Context): string {
  return (c.get("clientIp") as string | undefined) ?? "unknown"
}

/**
 * What per-address limits count. An IPv6 customer gets a whole /64 network
 * and could use a fresh address for every request, so the network counts as
 * one caller.
 */
export function rateLimitAddressOf(c: Context): string {
  const ip = clientIpOf(c)
  return isIP(ip) === 6 ? `${ipv6Network(ip)}::/64` : ip
}

function ipv6Network(ip: string): string {
  // The URL parser turns every spelling of an address into the shortest one.
  const [head = "", tail = ""] = new URL(`http://[${ip}]`).hostname.slice(1, -1).split("::")
  const left = head.split(":").filter(Boolean)
  const right = tail.split(":").filter(Boolean)
  const zeros = Array<string>(8 - left.length - right.length).fill("0")
  return [...left, ...zeros, ...right].slice(0, 4).join(":")
}
