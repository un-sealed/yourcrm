import { describe, expect, test } from "bun:test"
import { NextRequest } from "next/server"
import { proxy } from "../../proxy"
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
})
