import { describe, expect, test } from "bun:test"
import { createNonce, securityHeaders, type PageRequest } from "./security-headers"
import { parseWebSettings } from "./settings"

function headersFor(change: Partial<PageRequest> & { env?: Record<string, string> } = {}) {
  const { env = {}, ...rest } = change
  return securityHeaders({
    path: "/app/dashboard",
    nonce: "abc123",
    settings: parseWebSettings(env),
    publicApiUrl: "",
    development: false,
    ...rest,
  })
}

/** Directive name -> its sources. */
function policy(change?: Parameters<typeof headersFor>[0]): Map<string, string[]> {
  const value = headersFor(change)["content-security-policy"]!
  return new Map(
    value.split("; ").map((directive) => {
      const [name, ...sources] = directive.split(" ")
      return [name!, sources] as const
    }),
  )
}

describe("web/security headers", () => {
  test("only scripts carrying this page view's nonce may run", () => {
    expect(policy().get("script-src")).toEqual(["'self'", "'nonce-abc123'", "'strict-dynamic'"])
  })

  test("eval is for development only", () => {
    expect(policy({ development: true }).get("script-src")).toContain("'unsafe-eval'")
    expect(headersFor()["content-security-policy"]).not.toContain("unsafe-eval")
  })

  test("locks down plugins, base address, form targets and framing", () => {
    expect(policy().get("object-src")).toEqual(["'none'"])
    expect(policy().get("base-uri")).toEqual(["'self'"])
    expect(policy().get("form-action")).toEqual(["'self'"])
    expect(policy().get("frame-ancestors")).toEqual(["'none'"])
    expect(headersFor()["x-frame-options"]).toBe("DENY")
  })

  test("only public forms may be shown inside other websites", () => {
    expect(policy({ path: "/forms/frm_123" }).get("frame-ancestors")).toEqual(["*"])
    expect(headersFor({ path: "/forms/frm_123" })["x-frame-options"]).toBeUndefined()
    for (const path of [
      "/book/demo",
      "/app/forms/1",
      "/forms",
      "/forms/a/b",
      "/portal",
      "/login",
    ]) {
      expect(policy({ path }).get("frame-ancestors")).toEqual(["'none'"])
    }
  })

  test("the browser may talk to this site, its websocket and file storage, nothing else", () => {
    const env = {
      APP_URL: "https://crm.example.com",
      STORAGE_ENDPOINT: "http://minio:9000",
      STORAGE_PUBLIC_ENDPOINT: "https://files.example.com",
    }
    expect(policy({ env }).get("connect-src")).toEqual([
      "'self'",
      "wss://crm.example.com",
      "https://files.example.com",
    ])
  })

  test("an API on an origin of its own is allowed too, websocket included", () => {
    expect(policy({ publicApiUrl: "https://api.example.com" }).get("connect-src")).toEqual(
      expect.arrayContaining(["https://api.example.com", "wss://api.example.com"]),
    )
  })

  test("images from plain-http storage work where there is no https", () => {
    const env = { STORAGE_ENDPOINT: "http://localhost:9000" }
    expect(policy({ env }).get("img-src")).toContain("http://localhost:9000")
  })

  test("only file storage may be shown in a frame, for PDFs", () => {
    const env = { STORAGE_PUBLIC_ENDPOINT: "https://files.example.com" }
    expect(policy({ env }).get("frame-src")).toEqual(["'self'", "https://files.example.com"])
  })

  test("https is enforced only when the site is served over https", () => {
    const secure = { env: { APP_URL: "https://crm.example.com" } }
    expect(headersFor(secure)["strict-transport-security"]).toBe("max-age=31536000")
    expect(policy(secure).has("upgrade-insecure-requests")).toBe(true)
    expect(headersFor()["strict-transport-security"]).toBeUndefined()
    expect(policy().has("upgrade-insecure-requests")).toBe(false)
  })

  test("every page view gets a different nonce of 128 bits", () => {
    const nonces = new Set(Array.from({ length: 200 }, createNonce))
    expect(nonces.size).toBe(200)
    for (const nonce of nonces) expect(atob(nonce)).toHaveLength(16)
  })
})
