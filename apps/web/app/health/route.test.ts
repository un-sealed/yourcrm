import { afterEach, describe, expect, test } from "bun:test"
import { forwardToApi } from "@/lib/server/api-forward"
import { getWebSettings } from "@/lib/server/settings"
import { GET } from "./route"

const realFetch = globalThis.fetch

/** Every request leads to `answer`, which gets the path that was asked for. */
function network(answer: (request: Request) => Promise<Response> | Response) {
  const asked: Request[] = []
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    const request = new Request(url, init)
    asked.push(request)
    if (asked.length > 20) throw new Error("This never ends.")
    return answer(request)
  }) as unknown as typeof fetch
  return asked
}

const check = async (headers: Record<string, string> = {}) => {
  const response = await GET(new Request("http://localhost:3000/health", { headers }))
  return { status: response.status, body: await response.json() }
}

describe("web/health", () => {
  afterEach(() => {
    globalThis.fetch = realFetch
  })

  test("is ok when the API answers, and the API can tell who asked", async () => {
    const asked = network(() => Response.json({ error: {} }, { status: 401 }))
    expect(await check({ "x-unsealed-peer-address": "203.0.113.7" })).toEqual({
      status: 200,
      body: { status: "ok", checks: { web: { ok: true }, api: { ok: true } } },
    })
    expect(asked[0]!.headers.get("x-forwarded-for")).toBe("203.0.113.7")
  })

  test("asks with a session nobody has, because only then the API needs its database", async () => {
    const asked = network(() => Response.json({ error: {} }, { status: 401 }))
    await check()
    // A shorter one is refused without a look into the database (`resolveSession` in packages/auth).
    expect(asked[0]!.headers.get("cookie")).toMatch(/^unsealed_crm_session=[\w-]{16,}$/)
  })

  test.each([404, 500, 502, 503])("an API that says %d is not ok", async (status) => {
    network(() => new Response("", { status }))
    expect((await check()).body.status).toBe("degraded")
  })

  test("still answers 200 when the API is gone", async () => {
    network(() => {
      throw new TypeError("fetch failed")
    })
    expect(await check()).toMatchObject({ status: 200, body: { status: "degraded" } })
  })

  test("does not go round in circles when API_URL is this server's own address", async () => {
    const settings = getWebSettings()
    const asked = network((request) =>
      new URL(request.url).pathname === "/health"
        ? GET(request)
        : forwardToApi(request, {
            apiUrl: settings.API_URL,
            clientAddress: undefined,
            fetch: (url, init) => globalThis.fetch(url, init),
          }),
    )
    expect((await check()).body.status).toBe("degraded")
    expect(asked.length).toBeLessThan(5)
  })

  test("is ok when API_URL is the public address and only /api/* leads to the API", async () => {
    const asked = network((request) =>
      new URL(request.url).pathname.startsWith("/api/")
        ? Response.json({ error: {} }, { status: 401 })
        : GET(request),
    )
    expect((await check()).body.status).toBe("ok")
    expect(asked).toHaveLength(1)
  })
})
