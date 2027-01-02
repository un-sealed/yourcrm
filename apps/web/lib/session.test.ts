import { describe, expect, test } from "bun:test"
import { checkSession, isSignedIn, receivesSessionCookie } from "./session"

type Sent = { url: string; headers: Headers }

async function check(answer: () => Response | Promise<Response>, clientAddress?: string) {
  const sent: Sent[] = []
  const status = await checkSession("to/ken", {
    apiUrl: "http://api:4000",
    clientAddress,
    fetch: async (url, init) => {
      sent.push({ url, headers: new Headers(init.headers) })
      return answer()
    },
  })
  return { status, sent: sent[0]! }
}

describe("web/session check", () => {
  test("somebody in no workspace is signed in all the same", async () => {
    const { status } = await check(() => Response.json({ data: { user: {}, workspaceId: null } }))
    expect(status).toBe("no_workspace")
    expect(isSignedIn(status)).toBe(true)
    expect(isSignedIn("signed_out")).toBe(false)
  })

  test("a valid session is signed in", async () => {
    const { status, sent } = await check(() => Response.json({ data: { user: {} } }), "203.0.113.7")
    expect(status).toBe("signed_in")
    expect(sent.url).toBe("http://api:4000/api/v1/auth/me")
    expect(sent.headers.get("cookie")).toBe("unsealed_crm_session=to%2Fken")
    expect(sent.headers.get("x-forwarded-for")).toBe("203.0.113.7")
  })

  test("only a 401 means signed out", async () => {
    expect((await check(() => new Response("{}", { status: 401 }))).status).toBe("signed_out")
  })

  test.each([403, 404, 429, 500, 502, 503])("a %d is an outage, not a sign-out", async (code) => {
    expect((await check(() => new Response("{}", { status: code }))).status).toBe("unavailable")
  })

  test("an API that does not answer is an outage, not a sign-out", async () => {
    const { status } = await check(() => {
      throw new TypeError("fetch failed")
    })
    expect(status).toBe("unavailable")
  })

  test("knows when the session cookie belongs to another host", () => {
    const app = "https://crm.example.com"
    expect(receivesSessionCookie(app, "")).toBe(true)
    expect(receivesSessionCookie(app, "https://crm.example.com/")).toBe(true)
    // Cookies do not care about the port: the usual setup while developing.
    expect(receivesSessionCookie("http://localhost:3000", "http://localhost:4000")).toBe(true)
    expect(receivesSessionCookie(app, "https://api.example.com")).toBe(false)
  })
})
