import { describe, expect, test } from "bun:test"
import { Hono } from "hono"
import type { AppEnv } from "../hono-env"
import { rateLimitAddressOf, resolveClientIp } from "./client-ip"

const SOCKET = "10.0.0.9"

describe("api/lib/client-ip", () => {
  test.each([
    ["no proxy: the header is ignored", 0, "203.0.113.5", SOCKET],
    ["one proxy, no header", 1, undefined, SOCKET],
    ["one proxy: the entry it added", 1, "203.0.113.5", "203.0.113.5"],
    ["one proxy: an invented entry in front", 1, "1.2.3.4, 203.0.113.5", "203.0.113.5"],
    ["two proxies: the one before the last", 2, "1.2.3.4, 203.0.113.5, 10.0.0.1", "203.0.113.5"],
    ["fewer entries than proxies", 3, "203.0.113.5, 10.0.0.1", "203.0.113.5"],
    ["an entry that is not an address", 1, "203.0.113.5, unknown", SOCKET],
    ["an empty entry", 1, "203.0.113.5, ", SOCKET],
    ["IPv4 with a port", 1, "203.0.113.5:4711", "203.0.113.5"],
    ["IPv6 with a port", 1, "[2001:DB8::1]:4711", "2001:db8::1"],
  ])("%s", (_name, hops, header, expected) => {
    expect(resolveClientIp(SOCKET, header, hops)).toBe(expected)
  })

  test("the socket address gets one spelling", () => {
    expect(resolveClientIp("::ffff:127.0.0.1", undefined, 0)).toBe("127.0.0.1")
    expect(resolveClientIp("fe80::1%eth0", undefined, 0)).toBe("fe80::1")
    expect(resolveClientIp(undefined, undefined, 0)).toBeUndefined()
  })

  test.each([
    ["203.0.113.5", "203.0.113.5"],
    ["2001:db8:1:2:aaaa::1", "2001:db8:1:2::/64"],
    ["2001:db8:1:2:bbbb:1:2:3", "2001:db8:1:2::/64"],
    ["2001:db8::1", "2001:db8:0:0::/64"],
    ["::1", "0:0:0:0::/64"],
    ["64:ff9b::192.0.2.1", "64:ff9b:0:0::/64"],
  ])("limits count %s as %s", async (ip, expected) => {
    const app = new Hono<AppEnv>()
    app.get("/", (c) => {
      c.set("clientIp", ip)
      return c.text(rateLimitAddressOf(c))
    })
    expect(await (await app.request("/")).text()).toBe(expected)
  })
})
