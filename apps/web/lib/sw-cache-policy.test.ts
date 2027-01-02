import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"

/**
 * `public/sw-cache-policy.js` is a classic script (no ESM `export`) loaded
 * into the service worker via `importScripts`, so it can't be `import`ed
 * here directly. Evaluate the exact shipped file text instead — that way
 * this test can never drift from what the browser actually runs.
 */
type Policy = {
  isApiRequest: (url: URL) => boolean
  isBuildAsset: (url: URL) => boolean
  isStaticFile: (url: URL) => boolean
  isPagePayload: (url: URL, headers: Headers) => boolean
  isStorablePage: (response: Pick<Response, "ok" | "redirected" | "type">) => boolean
}

function loadPolicy(): Policy {
  const source = readFileSync(join(import.meta.dir, "..", "public", "sw-cache-policy.js"), "utf8")
  // The script publishes its functions on the worker's global, `self`.
  const scope = {} as Policy
  new Function("self", source)(scope)
  return scope
}

describe("service worker cache policy", () => {
  test("excludes the API on the page's own origin from caching", () => {
    const { isApiRequest } = loadPolicy()
    expect(isApiRequest(new URL("http://localhost:3000/api/v1/people"))).toBe(true)
  })

  test("excludes cross-origin API calls (NEXT_PUBLIC_API_URL) from caching", () => {
    const { isApiRequest } = loadPolicy()
    expect(isApiRequest(new URL("http://localhost:4000/api/v1/deals/123"))).toBe(true)
  })

  test("does not treat ordinary navigations or static files as API requests", () => {
    const { isApiRequest } = loadPolicy()
    expect(isApiRequest(new URL("http://localhost:3000/app/people"))).toBe(false)
    expect(isApiRequest(new URL("http://localhost:3000/manifest.webmanifest"))).toBe(false)
    expect(isApiRequest(new URL("http://localhost:3000/offline.html"))).toBe(false)
  })

  test("treats hashed /_next/static/ assets as cache-first build assets", () => {
    const { isBuildAsset } = loadPolicy()
    expect(isBuildAsset(new URL("http://localhost:3000/_next/static/chunks/main.js"))).toBe(true)
  })

  test("does not treat app pages as build assets", () => {
    const { isBuildAsset } = loadPolicy()
    expect(isBuildAsset(new URL("http://localhost:3000/app/people"))).toBe(false)
  })

  test("caches only our own public files stale-while-revalidate", () => {
    const { isStaticFile } = loadPolicy()
    expect(isStaticFile(new URL("http://localhost:3000/icons/icon-192.png"))).toBe(true)
    expect(isStaticFile(new URL("http://localhost:3000/manifest.webmanifest"))).toBe(true)
    // Live answers and pages must come from the network.
    expect(isStaticFile(new URL("http://localhost:3000/health"))).toBe(false)
    expect(isStaticFile(new URL("http://localhost:3000/app/icons/1"))).toBe(false)
  })

  test("recognises the page payloads Next's router fetches", () => {
    const { isPagePayload } = loadPolicy()
    const page = new URL("http://localhost:3000/app/deals")
    expect(isPagePayload(page, new Headers({ rsc: "1" }))).toBe(true)
    expect(isPagePayload(new URL(`${page}?_rsc=1abc`), new Headers())).toBe(true)
    expect(isPagePayload(page, new Headers())).toBe(false)
  })

  test("never stores a redirect or an error as a page", () => {
    const { isStorablePage } = loadPolicy()
    expect(isStorablePage({ ok: true, redirected: false, type: "basic" })).toBe(true)
    // The sign-in redirect, as the worker sees it on a navigation and on a followed link.
    expect(isStorablePage({ ok: false, redirected: false, type: "opaqueredirect" })).toBe(false)
    expect(isStorablePage({ ok: true, redirected: true, type: "basic" })).toBe(false)
    expect(isStorablePage({ ok: false, redirected: false, type: "basic" })).toBe(false)
  })
})
