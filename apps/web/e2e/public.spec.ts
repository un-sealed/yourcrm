import { expect, test } from "@playwright/test"
import { COMPANY, FACT_GAPS, LEGAL_PAGES, legalIsPublic } from "../lib/company"
import { SIGNED_OUT } from "./auth-state"

/** What visitors and search engines meet before anybody has signed in. */

test.use({ storageState: SIGNED_OUT })

test("the start page leads to sign-up and log-in, and its links work", async ({ page }) => {
  await page.goto("/")
  await expect(page).toHaveTitle("Unsealed CRM: the AI-native CRM, fully hosted")
  const main = page.getByRole("main")
  const signUp = main.getByRole("link", { name: "Create a workspace" })
  await expect(signUp).toHaveAttribute("href", "/signup")
  // The arrow in it got lost once, when the page became a server component.
  await expect(signUp.locator("svg path")).toHaveCount(1)
  await expect(main.getByRole("link", { name: "Log in" })).toHaveAttribute("href", "/login")
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1)
})

test("a shared link has a picture, a title and a description", async ({ page, request }) => {
  await page.goto("/")
  const content = (selector: string) => page.locator(selector).getAttribute("content")
  expect(await content('meta[name="description"]')).toContain("hosted for you")
  expect(await content('meta[property="og:title"]')).toContain("Unsealed CRM")
  const picture = await content('meta[property="og:image"]')
  // Its address is complete, as link previews need it, and the picture is there.
  const { pathname } = new URL(picture ?? "")
  const answer = await request.get(pathname)
  expect(answer.status()).toBe(200)
  expect(answer.headers()["content-type"]).toBe("image/png")
})

test("every public page has its own title", async ({ page }) => {
  for (const [path, title] of [
    ["/login", "Log in · Unsealed CRM"],
    ["/signup", "Create your workspace · Unsealed CRM"],
    ["/forgot-password", "Reset your password · Unsealed CRM"],
    ["/reset-password", "Choose a new password · Unsealed CRM"],
    ["/verify-email", "Confirm your email · Unsealed CRM"],
    ["/invite", "Your invitation · Unsealed CRM"],
    ["/unsubscribe", "Unsubscribe"],
    ["/portal/login", "Customer portal"],
    ["/book/no-such-link", "Book a time"],
  ] as const) {
    await page.goto(path)
    await expect(page, path).toHaveTitle(title)
  }
})

test("pages for people with a link or an account are not to be listed", async ({ page }) => {
  const robots = page.locator('meta[name="robots"]')
  for (const path of ["/portal/login", "/book/no-such-link", "/unsubscribe", "/invite"]) {
    await page.goto(path)
    await expect(robots.first(), path).toHaveAttribute("content", /noindex/)
    // A link to them shows no advertisement for us.
    await expect(page.locator('meta[property="og:image"]'), path).toHaveCount(0)
  }
  await page.goto("/")
  await expect(robots).toHaveCount(0)
})

test("search engines find the rules and the list of pages", async ({ request }) => {
  const robots = await (await request.get("/robots.txt")).text()
  for (const path of ["/api/", "/app", "/admin", "/onboarding"]) {
    expect(robots).toContain(`Disallow: ${path}\n`)
  }
  const listed = /^Sitemap: (.+)$/m.exec(robots)?.[1]
  const sitemap = await request.get(new URL(listed ?? "").pathname)
  expect(sitemap.status()).toBe(200)
  const text = await sitemap.text()
  expect(text).toContain("/signup</loc>")
  expect(text.includes("/legal/")).toBe(legalIsPublic())
})

test("legal drafts do not exist for visitors until they are published", async ({
  page,
  request,
}) => {
  const expected = legalIsPublic() ? 200 : 404
  for (const { href, title } of LEGAL_PAGES) {
    const answer = await request.get(href)
    expect(answer.status(), href).toBe(expected)
    if (expected === 200) continue
    // Neither the title nor the source of the "not found" page may give a draft away.
    const source = await answer.text()
    expect(source, href).not.toContain(`<title>${title}`)
    expect(source, href).not.toContain("A lawyer has to review")
  }
  for (const path of ["/", "/signup"]) {
    await page.goto(path)
    await expect(page.locator('a[href^="/legal/"]').first(), path).toBeVisible({
      visible: legalIsPublic(),
    })
  }
})

test("details of the company that are not published yet stay on the server", async ({ page }) => {
  const scripts: Promise<string>[] = []
  page.on("response", (response) => {
    if (response.request().resourceType() === "script") scripts.push(response.text())
  })
  for (const path of ["/", "/signup"]) await page.goto(path, { waitUntil: "networkidle" })
  expect(scripts.length).toBeGreaterThan(0)
  for (const source of await Promise.all(scripts)) {
    expect(source).not.toContain(FACT_GAPS.legalName)
  }
})

test("security.txt exists only with an address to write to", async ({ request }) => {
  const answer = await request.get("/.well-known/security.txt")
  if (COMPANY.securityEmail === null) {
    expect(answer.status()).toBe(404)
  } else {
    expect(await answer.text()).toContain(`Contact: mailto:${COMPANY.securityEmail}`)
  }
})

test("browsers that ask for /favicon.ico get one", async ({ request }) => {
  const answer = await request.get("/favicon.ico")
  expect(answer.status()).toBe(200)
  expect(answer.headers()["content-type"]).toContain("image/")
})
