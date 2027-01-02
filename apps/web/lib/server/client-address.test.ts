import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { createServer, request, Server } from "node:http"
import type { AddressInfo } from "node:net"
import { clientAddress, PEER_ADDRESS_HEADER, recordPeerAddresses } from "./client-address"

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

  test("a caller that hung up before it could be noted is unknown, not who it claims to be", () => {
    for (const peer of [null, ""]) {
      expect(address(0, "6.6.6.6", peer)).toBeUndefined()
      expect(address(1, "6.6.6.6, 203.0.113.7", peer)).toBe("203.0.113.7")
    }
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

describe("web/peer address", () => {
  const { emit } = Server.prototype
  const server = createServer((incoming, answer) => {
    answer.end(incoming.headers[PEER_ADDRESS_HEADER])
  })
  server.on("upgrade", (incoming, socket) => {
    const peer = String(incoming.headers[PEER_ADDRESS_HEADER])
    socket.end(`HTTP/1.1 200 OK\r\nContent-Length: ${peer.length}\r\n\r\n${peer}`)
  })

  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
    // In this order on purpose: Next calls it when its server is already listening.
    recordPeerAddresses()
  })
  afterAll(() => {
    Server.prototype.emit = emit
    server.close()
  })

  const noted = (headers: Record<string, string>) =>
    new Promise<string>((resolve, reject) => {
      const { port } = server.address() as AddressInfo
      const sent = { ...headers, [PEER_ADDRESS_HEADER]: "6.6.6.6" }
      const asking = request({ host: "127.0.0.1", port, headers: sent }, (answer) => {
        let text = ""
        answer.on("data", (chunk) => (text += String(chunk)))
        answer.on("end", () => resolve(text))
      })
      asking.on("error", reject)
      asking.end()
    })

  test("is the machine that called, never what it claims", async () => {
    expect(await noted({})).toBe("127.0.0.1")
  })

  test("is noted for websocket handshakes too", async () => {
    expect(await noted({ connection: "Upgrade", upgrade: "websocket" })).toBe("127.0.0.1")
  })
})
