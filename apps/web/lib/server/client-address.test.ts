import { describe, expect, test } from "bun:test"
import { clientAddress, PEER_ADDRESS_HEADER } from "./client-address"

function address(hops: number, forwardedFor: string | null, peer: string | null) {
  const headers = new Headers()
  if (forwardedFor !== null) headers.set("x-forwarded-for", forwardedFor)
  if (peer !== null) headers.set(PEER_ADDRESS_HEADER, peer)
  return clientAddress(headers, hops)
}

describe("web/client address", () => {
  test("with no proxy in front, only the caller itself counts", () => {
    expect(address(0, null, "203.0.113.7")).toBe("203.0.113.7")
    expect(address(0, "6.6.6.6", "203.0.113.7")).toBe("203.0.113.7")
  })

  test("behind one proxy, takes the address that proxy reported", () => {
    expect(address(1, "203.0.113.7", "10.0.0.2")).toBe("203.0.113.7")
  })

  test("an address invented by the visitor is never used", () => {
    expect(address(1, "6.6.6.6, 203.0.113.7", "10.0.0.2")).toBe("203.0.113.7")
    expect(address(2, "6.6.6.6, 203.0.113.7, 10.0.0.9", "10.0.0.2")).toBe("203.0.113.7")
  })

  test("falls back to the nearest known address when the chain is shorter than expected", () => {
    expect(address(2, null, "10.0.0.2")).toBe("10.0.0.2")
    expect(address(0, null, null)).toBeUndefined()
  })

  test("writes an IPv4 address the same way however the socket reports it", () => {
    expect(address(0, null, "::ffff:203.0.113.7")).toBe("203.0.113.7")
    expect(address(0, null, "2001:db8::7")).toBe("2001:db8::7")
  })
})
