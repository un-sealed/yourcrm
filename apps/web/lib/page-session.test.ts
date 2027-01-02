import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { cancelSignOut } from "./session-expiry"

type PageSessionModule = typeof import("./page-session")

const realFetch = globalThis.fetch
const realWindow = globalThis.window
const RealChannel = globalThis.BroadcastChannel
const ADA = { userId: "ada", workspaceId: "acme" }

let loads = 0
let visited: string[] = []
let asked: string[] = []
let onPageShow: (event: { persisted: boolean }) => void = () => undefined
const otherTab = new RealChannel("unsealed-crm.session")

/** Every page loaded here lives on in this process, so its channel has to be closed for it. */
let channels: BroadcastChannel[] = []
class PageChannel extends RealChannel {
  constructor(name: string) {
    super(name)
    channels.push(this)
  }
}

/** Loads a page: a fresh copy of the module, in a tab on `address`. */
async function loadPage(address: string, me: () => Response = () => new Response(null)) {
  const url = new URL(address, "https://crm.example.com")
  const value = {
    location: {
      pathname: url.pathname,
      search: url.search,
      hash: url.hash,
      assign: (to: string) => void visited.push(to),
    },
    addEventListener: (_: string, listener: typeof onPageShow) => void (onPageShow = listener),
  }
  Object.defineProperty(globalThis, "window", { value, configurable: true })
  globalThis.fetch = (async (input: string) => {
    asked.push(input)
    return me()
  }) as unknown as typeof fetch
  const fresh = `./page-session.ts?load=${++loads}`
  const page = (await import(fresh)) as PageSessionModule
  page.watchSession()
  return page
}

const signedIn = (userId: string, workspaceId: string | null) => () =>
  Response.json({ data: { user: { id: userId }, workspaceId } })

/** Lets a message from another tab arrive, and the question to the API that follows it. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

describe("web/page session", () => {
  beforeEach(() => {
    visited = []
    asked = []
    cancelSignOut()
    globalThis.BroadcastChannel = PageChannel
  })
  afterEach(() => {
    for (const channel of channels) channel.close()
    channels = []
    globalThis.BroadcastChannel = RealChannel
    globalThis.fetch = realFetch
    Object.defineProperty(globalThis, "window", { value: realWindow, configurable: true })
  })

  test("requests name the workspace as soon as it is known", async () => {
    const page = await loadPage("/app/deals")
    expect(page.workspaceHeaders()).toEqual({})
    page.rememberSession(ADA)
    page.rememberSession({ ...ADA })
    expect(page.workspaceHeaders()).toEqual({ "x-workspace-id": "acme" })
    expect(visited).toEqual([])
  })

  test.each([
    ["another workspace", { ...ADA, workspaceId: "beta" }],
    ["another person", { ...ADA, userId: "bob" }],
    ["no workspace any more", { ...ADA, workspaceId: null }],
  ])("starts afresh at the dashboard for %s", async (_, now) => {
    const page = await loadPage("/app/deals/0190-of-acme?tab=notes")
    page.rememberSession(ADA)
    page.rememberSession(now)
    expect(visited).toEqual(["/app/dashboard"])
    // It still belongs to the old workspace until it is gone.
    expect(page.workspaceHeaders()).toEqual({ "x-workspace-id": "acme" })
  })

  test("keeps the address where it means the same in every workspace", async () => {
    const page = await loadPage("/admin/ai?tab=usage")
    page.rememberSession(ADA)
    page.rememberSession({ ...ADA, workspaceId: "beta" })
    expect(visited).toEqual(["/admin/ai?tab=usage"])
  })

  test("many refused requests lead to one page load", async () => {
    const page = await loadPage("/app/deals")
    page.rememberSession(ADA)
    for (let i = 0; i < 5; i++) page.handleRefusal("WORKSPACE_CHANGED")
    expect(visited).toEqual(["/app/dashboard"])
  })

  test("people without a workspace get to choose one, and are not sent in circles", async () => {
    const page = await loadPage("/app/deals")
    page.handleRefusal("FORBIDDEN")
    expect(visited).toEqual([])
    page.handleRefusal("NO_WORKSPACE")
    expect(visited).toEqual(["/workspaces"])

    cancelSignOut()
    const chooser = await loadPage("/workspaces")
    chooser.rememberSession({ ...ADA, workspaceId: null })
    chooser.handleRefusal("NO_WORKSPACE")
    expect(visited).toEqual(["/workspaces"])
  })

  test("hears of a switch in another tab", async () => {
    const page = await loadPage("/app/deals", signedIn("ada", "beta"))
    page.rememberSession(ADA)
    otherTab.postMessage("changed")
    await settle()
    expect(asked).toEqual(["/api/v1/auth/me"])
    expect(visited).toEqual(["/app/dashboard"])
  })

  test("stays when the other tab signed in to the same workspace", async () => {
    const page = await loadPage("/app/deals", signedIn("ada", "acme"))
    page.rememberSession(ADA)
    otherTab.postMessage("changed")
    await settle()
    expect(asked).toHaveLength(1)
    expect(visited).toEqual([])
  })

  test("a page that is still loading does not guess which workspace it got", async () => {
    await loadPage("/app/deals", signedIn("ada", "beta"))
    otherTab.postMessage("changed")
    await settle()
    expect(asked).toEqual([])
    expect(visited).toEqual(["/app/dashboard"])
  })

  test("signing out in another tab ends this one too", async () => {
    const page = await loadPage("/app/deals", () => new Response(null, { status: 401 }))
    page.rememberSession(ADA)
    otherTab.postMessage("changed")
    await settle()
    expect(visited).toEqual(["/login?next=%2Fapp%2Fdeals"])
  })

  test("a page brought back with the back button asks again", async () => {
    const page = await loadPage("/app/deals", signedIn("ada", "beta"))
    page.rememberSession(ADA)
    onPageShow({ persisted: false })
    await settle()
    expect(asked).toEqual([])
    onPageShow({ persisted: true })
    await settle()
    expect(visited).toEqual(["/app/dashboard"])
  })

  test.each(["/login", "/invite", "/portal", "/"])("leaves visitors of %s alone", async (path) => {
    const page = await loadPage(path, signedIn("bob", "beta"))
    page.rememberSession(ADA)
    page.rememberSession({ ...ADA, workspaceId: null })
    page.handleRefusal("NO_WORKSPACE")
    otherTab.postMessage("changed")
    await settle()
    expect(visited).toEqual([])
  })
})
