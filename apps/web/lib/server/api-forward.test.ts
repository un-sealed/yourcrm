import { afterEach, describe, expect, spyOn, test } from "bun:test"
import { forwardToApi } from "./api-forward"
import { PEER_ADDRESS_HEADER } from "./client-address"

const SITE = "https://crm.example.com"

type Call = { url: string; init: RequestInit; headers: Headers }

/** Runs one request through the forwarder against an API that gives `answer`. */
async function send(
  path: string,
  init: RequestInit = {},
  answer: () => Response | Promise<Response> = () => Response.json({ data: 1 }),
) {
  const calls: Call[] = []
  const response = await forwardToApi(new Request(SITE + path, init), {
    apiUrl: "http://api:4000",
    clientAddress: "203.0.113.7",
    fetch: async (url, sent) => {
      calls.push({ url: String(url), init: sent, headers: new Headers(sent.headers) })
      return answer()
    },
  })
  return { response, calls, call: calls[0] }
}

const log = spyOn(console, "error").mockImplementation(() => undefined)
afterEach(() => log.mockClear())

describe("web/api forwarding", () => {
  test("keeps method, path, query and body", async () => {
    const { call } = await send("/api/v1/people?q=a%2Fb&q=c", { method: "POST", body: "{}" })
    expect(call!.url).toBe("http://api:4000/api/v1/people?q=a%2Fb&q=c")
    expect(call!.init.method).toBe("POST")
    expect(await new Response(call!.init.body as BodyInit).text()).toBe("{}")
  })

  test("passes cookies and origin on, and says who the visitor is", async () => {
    const { call } = await send("/api/v1/people", {
      headers: {
        cookie: "unsealed_crm_session=abc",
        origin: SITE,
        "x-forwarded-for": "6.6.6.6",
        "x-request-id": "req-1",
        [PEER_ADDRESS_HEADER]: "6.6.6.6",
      },
    })
    expect(call!.headers.get("cookie")).toBe("unsealed_crm_session=abc")
    expect(call!.headers.get("origin")).toBe(SITE)
    expect(call!.headers.get("x-request-id")).toBe("req-1")
    expect(call!.headers.get("x-forwarded-for")).toBe("203.0.113.7")
    expect(call!.headers.has(PEER_ADDRESS_HEADER)).toBe(false)
  })

  test("drops headers that belong to the visitor's own connection", async () => {
    const { call } = await send("/api/v1/people", {
      headers: { connection: "keep-alive, x-hop", "x-hop": "1", te: "trailers", expect: "x" },
    })
    for (const name of ["connection", "x-hop", "te", "expect", "host"]) {
      expect(call!.headers.has(name)).toBe(false)
    }
  })

  test("returns status, headers and every cookie unchanged", async () => {
    const { response } = await send("/api/v1/auth/login", { method: "POST", body: "{}" }, () => {
      const headers = new Headers({ "retry-after": "7" })
      headers.append("set-cookie", "a=1; Expires=Wed, 01 Jan 2031 00:00:00 GMT")
      headers.append("set-cookie", "b=2; Path=/")
      return Response.json({ error: { code: "RATE_LIMITED" } }, { status: 429, headers })
    })
    expect(response.status).toBe(429)
    expect(response.headers.get("retry-after")).toBe("7")
    expect(response.headers.getSetCookie()).toEqual([
      "a=1; Expires=Wed, 01 Jan 2031 00:00:00 GMT",
      "b=2; Path=/",
    ])
    expect(await response.json()).toEqual({ error: { code: "RATE_LIMITED" } })
  })

  test("leaves redirects to the browser", async () => {
    const location = "https://files.example.com/signed?x=1"
    const { response, call } = await send("/api/v1/files/1", {}, () =>
      Response.redirect(location, 302),
    )
    expect(call!.init.redirect).toBe("manual")
    expect(response.status).toBe(302)
    expect(response.headers.get("location")).toBe(location)
  })

  test("does not claim a body is compressed after unpacking it", async () => {
    const headers = { "content-encoding": "gzip", "content-length": "12" }
    const { response } = await send("/api/v1/x", {}, () => new Response("plain", { headers }))
    expect(response.headers.has("content-encoding")).toBe(false)
    expect(response.headers.has("content-length")).toBe(false)
  })

  test("AI assistants get through with their key, and hear why they are refused", async () => {
    const challenge = 'Bearer realm="Unsealed CRM", error="invalid_token"'
    const { call, response } = await send(
      "/mcp",
      {
        method: "POST",
        body: "{}",
        headers: { authorization: "Bearer ucrm_sk_x", "mcp-protocol-version": "2025-06-18" },
      },
      () => Response.json({}, { status: 401, headers: { "www-authenticate": challenge } }),
    )
    expect(call!.url).toBe("http://api:4000/mcp")
    expect(call!.headers.get("authorization")).toBe("Bearer ucrm_sk_x")
    expect(call!.headers.get("mcp-protocol-version")).toBe("2025-06-18")
    expect(response.status).toBe(401)
    expect(response.headers.get("www-authenticate")).toBe(challenge)
  })

  test.each([
    "/api/%2e%2e/metrics",
    "/api/x/../../metrics",
    "/api/%2E%2E/ready",
    "/mcp/../metrics",
    "/mcpx",
  ])("does not let %s reach the API's internal pages", async (path) => {
    const { response, calls } = await send(path)
    expect(response.status).toBe(404)
    expect(calls).toHaveLength(0)
  })

  test("an API that cannot be reached is a 502 in the usual envelope, and a log line", async () => {
    const { response } = await send(
      "/api/v1/search?q=secret",
      { headers: { "x-request-id": "req-9" } },
      () => {
        throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } })
      },
    )
    expect(response.status).toBe(502)
    expect(await response.json()).toEqual({
      error: { code: "API_UNREACHABLE", message: expect.any(String), requestId: "req-9" },
    })
    const line = String(log.mock.calls[0]?.[0])
    expect(JSON.parse(line)).toMatchObject({ cause: "ECONNREFUSED", path: "/api/v1/search" })
    expect(line).not.toContain("secret")
  })

  test("stops when API_URL points back at this server", async () => {
    const first = await send("/api/v1/people")
    const again = await send("/api/v1/people", {
      headers: { via: first.call!.headers.get("via")! },
    })
    expect(again.response.status).toBe(508)
    expect(again.calls).toHaveLength(0)
  })

  test("says nothing when the visitor has already left", async () => {
    const { response } = await send("/api/v1/people", { signal: AbortSignal.abort() }, () => {
      throw new DOMException("aborted", "AbortError")
    })
    expect(response.status).toBe(499)
    expect(log).not.toHaveBeenCalled()
  })
})
