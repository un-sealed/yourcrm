import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { apiFetch } from "./api-client"
import { cancelSignOut, expectSignOut } from "./session-expiry"

const realFetch = globalThis.fetch
const realWindow = globalThis.window

let visited: string[] = []
let requests: string[] = []

/** A browser tab on `address`, in front of an API that answers each path with a status. */
function openTab(address: string, statusOf: (path: string) => number) {
  const url = new URL(address, "https://crm.example.com")
  const location = {
    pathname: url.pathname,
    search: url.search,
    hash: url.hash,
    assign: (to: string) => void visited.push(to),
  }
  const value = { location, addEventListener: () => undefined }
  Object.defineProperty(globalThis, "window", { value, configurable: true })
  globalThis.fetch = (async (input: string) => {
    requests.push(input)
    return Response.json({ error: { code: "X", message: "x" } }, { status: statusOf(input) })
  }) as unknown as typeof fetch
}

/** Lets the follow-up question to the API finish. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 5))

describe("web/session expiry", () => {
  beforeEach(() => {
    visited = []
    requests = []
    cancelSignOut()
  })
  afterEach(() => {
    globalThis.fetch = realFetch
    Object.defineProperty(globalThis, "window", { value: realWindow, configurable: true })
  })

  test("goes to the sign-in page once and remembers the place", async () => {
    openTab("/app/deals?stage=won#top", () => 401)
    const calls = ["/api/v1/deals", "/api/v1/notifications", "/api/v1/auth/me"].map((path) =>
      apiFetch(path).catch((error: Error) => error.name),
    )
    // The pages that asked still get their error.
    expect(await Promise.all(calls)).toEqual(["ApiError", "ApiError", "ApiError"])
    await settle()
    expect(visited).toEqual(["/login?next=%2Fapp%2Fdeals%3Fstage%3Dwon%23top"])
  })

  test("stays when one endpoint says 401 but the session is fine", async () => {
    openTab("/app/settings", (path) => (path === "/api/v1/auth/me" ? 200 : 401))
    await apiFetch("/api/v1/odd").catch(() => undefined)
    await settle()
    expect(requests).toEqual(["/api/v1/odd", "/api/v1/auth/me"])
    expect(visited).toEqual([])
    // A later, real expiry is still noticed.
    openTab("/app/settings", () => 401)
    await apiFetch("/api/v1/odd").catch(() => undefined)
    await settle()
    expect(visited).toHaveLength(1)
  })

  test("stays when the API is down while asking", async () => {
    openTab("/app/settings", (path) => (path === "/api/v1/auth/me" ? 502 : 401))
    await apiFetch("/api/v1/odd").catch(() => undefined)
    await settle()
    expect(visited).toEqual([])
  })

  test.each(["/", "/login", "/signup", "/portal", "/portal/invoices", "/book/demo", "/apply"])(
    "leaves visitors of %s alone",
    async (address) => {
      openTab(address, () => 401)
      await apiFetch("/api/v1/portal/me").catch(() => undefined)
      await settle()
      expect(visited).toEqual([])
      expect(requests).toHaveLength(1)
    },
  )

  test.each(["/admin/ai", "/onboarding"])("covers %s as well", async (address) => {
    openTab(address, () => 401)
    await apiFetch("/api/v1/auth/me").catch(() => undefined)
    await settle()
    expect(visited).toEqual([`/login?next=${encodeURIComponent(address)}`])
  })

  test("signing out on purpose does not ask to come back", async () => {
    openTab("/app/deals", () => 401)
    expectSignOut()
    await apiFetch("/api/v1/notifications").catch(() => undefined)
    await settle()
    expect(visited).toEqual([])
  })
})
