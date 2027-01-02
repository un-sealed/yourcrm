import { describe, expect, test } from "bun:test"
import { loginPath, safeNextPath, withNext } from "./next-path"

describe("web/next-path", () => {
  test("keeps path, query and fragment of a page on this site", () => {
    expect(safeNextPath("/app/deals?stage=won&q=a%20b#notes")).toBe(
      "/app/deals?stage=won&q=a%20b#notes",
    )
    expect(safeNextPath("/")).toBe("/")
    expect(safeNextPath("/app/search?q=https://example.com")).toBe(
      "/app/search?q=https://example.com",
    )
  })

  const refused: [what: string, value: string | string[] | null | undefined][] = [
    ["nothing", undefined],
    ["an empty value", ""],
    ["a repeated parameter", ["/app", "/app/deals"]],
    ["an absolute address", "https://evil.example/app"],
    ["a script", "javascript:alert(1)"],
    ["a data address", "data:text/html,<h1>hi"],
    ["a path without a leading slash", "app/deals"],
    ["a protocol-relative address", "//evil.example"],
    ["a backslash read as a slash", "/\\evil.example"],
    ["two backslashes", "\\\\evil.example"],
    ["a tab that browsers drop", "/\t/evil.example"],
    ["a line break that browsers drop", "/\n/evil.example"],
    ["a dot segment that resolves to //", "/.//evil.example"],
    ["a parent segment that resolves to //", "/app/..//evil.example"],
    ["an encoded dot segment that resolves to //", "/%2e//evil.example"],
    ["a leading space", " //evil.example"],
  ]
  test.each(refused)("refuses %s", (_what, value) => {
    expect(safeNextPath(value)).toBeNull()
  })

  test("whatever is accepted stays on this site when a browser follows it", () => {
    const site = "https://crm.example.com"
    const tricks = ["/%2F%2Fevil.example", "/%5Cevil.example", "/@evil.example", "/app/%2e%2e//x"]
    for (const value of tricks) {
      const path = safeNextPath(value)
      if (path !== null) expect(new URL(path, `${site}/login`).origin).toBe(site)
    }
  })

  test("does not lead back to the sign-in pages or into the API", () => {
    expect(safeNextPath("/login?next=/login")).toBeNull()
    expect(safeNextPath("/signup")).toBeNull()
    expect(safeNextPath("/app/../login")).toBeNull()
    expect(safeNextPath("/api/v1/auth/me")).toBeNull()
    expect(safeNextPath("/loginhelp")).toBe("/loginhelp")
  })

  test("builds sign-in addresses that read back the same", () => {
    const destination = "/app/deals?stage=won&x=1#top"
    const login = loginPath(destination)
    expect(login).toBe("/login?next=%2Fapp%2Fdeals%3Fstage%3Dwon%26x%3D1%23top")
    expect(new URL(login, "http://localhost").searchParams.get("next")).toBe(destination)
    expect(loginPath("//evil.example")).toBe("/login")
    expect(loginPath(null)).toBe("/login")
    expect(withNext("/signup", destination)).toBe(login.replace("/login", "/signup"))
    expect(withNext("/login", null)).toBe("/login")
  })
})
