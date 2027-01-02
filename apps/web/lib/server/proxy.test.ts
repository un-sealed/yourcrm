import { describe, expect, test } from "bun:test"
import { unstable_doesMiddlewareMatch as runsFor } from "next/experimental/testing/server"
import { NextRequest } from "next/server"
import { config, proxy } from "../../proxy"
import { PEER_ADDRESS_HEADER } from "./client-address"
import { NONCE_HEADER, REQUESTED_PATH_HEADER } from "./request-headers"

const open = (path: string, headers: Record<string, string> = {}) =>
  proxy(new NextRequest(`http://localhost:3000${path}`, { headers }))

/** A request header as the page will see it (Next carries overrides in response headers). */
const pageSees = (response: Response, name: string) =>
  response.headers.get(`x-middleware-request-${name}`)

describe("web/proxy", () => {
  test("the page and the browser are told the same nonce", () => {
    const response = open("/app/dashboard")
    const nonce = pageSees(response, NONCE_HEADER)
    expect(nonce).toBeTruthy()
    expect(response.headers.get("content-security-policy")).toContain(`'nonce-${nonce}'`)
    expect(pageSees(response, "content-security-policy")).toBe(
      response.headers.get("content-security-policy"),
    )
    expect(pageSees(open("/app/dashboard"), NONCE_HEADER)).not.toBe(nonce)
  })

  test("the page is told which address was asked for, whatever the visitor claims", () => {
    const response = open("/app/deals?stage=won&x=1", {
      [REQUESTED_PATH_HEADER]: "/app/somewhere-else",
      [NONCE_HEADER]: "guessed",
    })
    expect(pageSees(response, REQUESTED_PATH_HEADER)).toBe("/app/deals?stage=won&x=1")
    expect(pageSees(response, NONCE_HEADER)).not.toBe("guessed")
  })

  test("websockets go to the API with path and query intact", () => {
    const response = open("/api/v1/notifications/ws?v=1", { upgrade: "websocket" })
    expect(response.headers.get("x-middleware-rewrite")).toBe(
      "http://localhost:4000/api/v1/notifications/ws?v=1",
    )
  })

  test("the API is told who opened a websocket, whatever the visitor claims", () => {
    const response = open("/api/v1/notifications/ws", {
      upgrade: "websocket",
      cookie: "unsealed_crm_session=abc",
      "x-forwarded-for": "6.6.6.6",
      [PEER_ADDRESS_HEADER]: "203.0.113.7",
    })
    expect(pageSees(response, "x-forwarded-for")).toBe("203.0.113.7")
    expect(pageSees(response, "cookie")).toBe("unsealed_crm_session=abc")
    expect(pageSees(response, PEER_ADDRESS_HEADER)).toBeNull()
  })

  test("of the API's addresses, takes real websocket handshakes and nothing else", () => {
    const takes = (headers: Record<string, string>) =>
      runsFor({ config, url: "/api/v1/auth/login", headers })
    expect(takes({ connection: "Upgrade", upgrade: "websocket" })).toBe(true)
    expect(takes({ connection: "keep-alive, Upgrade", upgrade: "websocket" })).toBe(true)
    expect(takes({ connection: "upgrade", upgrade: "WebSocket" })).toBe(true)
    expect(takes({})).toBe(false)
    // An ordinary request. The route handler replaces a made-up `X-Forwarded-For`.
    expect(takes({ upgrade: "websocket" })).toBe(false)
    expect(takes({ connection: "keep-alive", upgrade: "websocket" })).toBe(false)
  })

  test("runs for every page, but not for files", () => {
    for (const url of ["/", "/login", "/app/deals?x=1", "/forms/a", "/apiary", "/mcp-guide"]) {
      expect(runsFor({ config, url })).toBe(true)
    }
    for (const url of ["/_next/static/a.js", "/icons/icon.svg", "/sw.js", "/offline.html"]) {
      expect(runsFor({ config, url })).toBe(false)
    }
  })

  test("leaves the address for AI assistants to the API", () => {
    expect(runsFor({ config, url: "/mcp" })).toBe(false)
  })
})
