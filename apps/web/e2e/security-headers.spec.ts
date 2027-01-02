import { expect, test, type Page } from "@playwright/test"

import { SIGNED_OUT } from "./auth-state"

/** The browser-side protections: present on every page, and no page trips over them. */

const PUBLIC_PAGES = [
  "/",
  "/login",
  "/signup",
  "/portal/login",
  "/portal/verify?token=invented",
  "/unsubscribe?token=invented",
  "/book/unknown",
  "/no-such-page",
]

const MEMBER_PAGES = [
  "/app/dashboard",
  "/app/people",
  "/app/deals",
  "/app/pipelines",
  "/app/calendar",
  "/app/inbox",
  "/app/files",
  "/app/reports",
  "/app/dashboards",
  "/app/automation",
  "/app/ai",
  "/app/settings",
  "/app/no-such-page",
  "/onboarding",
  "/admin/ai",
]

const BROKEN = /Content Security Policy|hydrat|Minified React error #(418|419|42[1-5])/i

/** Opens each page and returns what the browser blocked or React could not reconcile. */
async function complaints(page: Page, paths: string[], theme: "light" | "dark"): Promise<string[]> {
  const found: string[] = []
  const record = (text: string) => {
    if (BROKEN.test(text)) found.push(`${new URL(page.url()).pathname}: ${text.slice(0, 300)}`)
  }
  page.on("console", (message) => record(message.text()))
  page.on("pageerror", (error) => record(String(error)))
  await page.addInitScript((value) => localStorage.setItem("theme", value), theme)
  for (const path of paths) {
    await page.goto(path, { waitUntil: "networkidle" })
    // The theme comes from an inline script, the first thing a wrong nonce would break.
    await expect(page.locator("html")).toHaveClass(theme === "dark" ? /\bdark\b/ : /\blight\b/)
  }
  return found
}

for (const theme of ["light", "dark"] as const) {
  test(`member pages work under the policy (${theme})`, async ({ page }) => {
    test.setTimeout(120_000)
    expect(await complaints(page, MEMBER_PAGES, theme)).toEqual([])
  })
}

test.describe("signed out", () => {
  test.use({ storageState: SIGNED_OUT })

  for (const theme of ["light", "dark"] as const) {
    test(`public pages work under the policy (${theme})`, async ({ page }) => {
      test.setTimeout(60_000)
      expect(await complaints(page, PUBLIC_PAGES, theme)).toEqual([])
    })
  }
})

test("pages carry the protective headers", async ({ request }) => {
  for (const path of ["/", "/app/dashboard", "/no-such-page"]) {
    const headers = (await request.get(path)).headers()
    const policy = headers["content-security-policy"] ?? ""
    for (const rule of ["object-src 'none'", "base-uri 'self'", "form-action 'self'"]) {
      expect(policy, path).toContain(rule)
    }
    expect(policy, path).toContain("frame-ancestors 'none'")
    expect(policy, path).toMatch(/script-src [^;]*'nonce-[\w+/=]{20,}'/)
    expect(headers["x-frame-options"], path).toBe("DENY")
    expect(headers["x-content-type-options"], path).toBe("nosniff")
    expect(headers["referrer-policy"], path).toBe("strict-origin-when-cross-origin")
    expect(headers["permissions-policy"], path).toContain("camera=()")
    expect(headers["x-powered-by"], path).toBeUndefined()
  }
})

test("every page view has its own nonce", async ({ request }) => {
  const nonce = async () =>
    /'nonce-([^']+)'/.exec((await request.get("/login")).headers()["content-security-policy"]!)?.[1]
  const [first, second] = [await nonce(), await nonce()]
  expect(first).toBeTruthy()
  expect(second).not.toBe(first)
})

test("markup smuggled into a page cannot run code", async ({ page }) => {
  // What a customer's name or an imported note would do if a page ever printed it unescaped.
  const smuggled = `
    <script>document.documentElement.dataset.smuggled = "script"</script>
    <img src="/no-such.png" onerror="document.documentElement.dataset.smuggled = 'handler'">
    <a id="smuggled" href="javascript:void(document.documentElement.dataset.smuggled = 'link')">x</a>`
  await page.route("**/login", async (route) => {
    const response = await route.fetch()
    const body = (await response.text()).replace("</body>", `${smuggled}</body>`)
    await route.fulfill({ response, body })
  })
  const blocked: string[] = []
  page.on("console", (message) => {
    if (message.text().includes("Content Security Policy")) blocked.push(message.text())
  })

  await page.goto("/login", { waitUntil: "networkidle" })
  await page.locator("#smuggled").evaluate((link) => (link as HTMLAnchorElement).click())
  // The script, the handler and the link: three attempts, three refusals.
  await expect.poll(() => blocked.length).toBe(3)
  expect(await page.locator("html").getAttribute("data-smuggled")).toBeNull()
})
