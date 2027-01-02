import { expect, test } from "@playwright/test"

import { EMAIL, PASSWORD, SIGNED_OUT } from "./auth-state"

/** What a signed-in member experiences around signing in, signing out and a session that ends. */

test("people who are signed in skip the sign-in pages", async ({ page }) => {
  await page.goto("/login")
  await expect(page).toHaveURL(/\/app\/dashboard$/)
  await page.goto("/signup")
  await expect(page).toHaveURL(/\/app\/dashboard$/)
  await page.goto("/login?next=%2Fapp%2Fpeople%3Fq%3Dada")
  await expect(page).toHaveURL(/\/app\/people\?q=ada$/)
})

test("?next= never leads to another site", async ({ page, baseURL }) => {
  const elsewhere = [
    "https://evil.example/",
    "//evil.example",
    "/\\evil.example",
    "/.//evil.example",
  ]
  for (const next of elsewhere) {
    const answer = await page.request.get(`/login?next=${encodeURIComponent(next)}`, {
      maxRedirects: 0,
    })
    expect(answer.status()).toBe(307)
    const target = new URL(answer.headers()["location"] ?? "", baseURL)
    expect(target.href).toBe(new URL("/app/dashboard", baseURL).href)
  }
})

test("a session that ends while someone is working leads to sign-in once", async ({
  page,
  context,
}) => {
  // The heading is there before the page has asked the API for anything. Wait for the answers too,
  // or the page itself notices the missing cookie before the click below.
  await page.goto("/app/people", { waitUntil: "networkidle" })
  await expect(page.getByRole("heading", { level: 1, name: "People" })).toBeVisible()

  const loaded: string[] = []
  page.on("request", (request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      loaded.push(new URL(request.url()).pathname)
    }
  })
  await context.clearCookies()
  await page
    .getByRole("navigation", { name: "Primary" })
    .getByRole("link", { name: /^Companies/ })
    .click()

  await page.waitForURL(/\/login\?next=/)
  // The page people were on, including what it keeps in its address (here a filter).
  const next = new URL(page.url()).searchParams.get("next") ?? ""
  expect(new URL(next, page.url()).pathname).toBe("/app/companies")
  // Every widget of the page was refused. That must not turn into a loop.
  await page.waitForLoadState("networkidle")
  expect(loaded).toEqual(["/login"])
  await expect(page.getByRole("heading", { name: "Log in to Unsealed CRM" })).toBeVisible()
})

test.describe("signing out", () => {
  // Signing out ends the session for good, so this must not be the shared one.
  test.use({ storageState: SIGNED_OUT })

  test("closes the app for this browser", async ({ page }) => {
    const login = await page.request.post("/api/v1/auth/login", {
      data: { email: EMAIL, password: PASSWORD },
    })
    expect(login.status()).toBe(200)

    await page.goto("/app/people")
    await page.getByRole("button", { name: /^Account menu for / }).click()
    await page.getByRole("menuitem", { name: "Sign out" }).click()
    // Leaving on purpose: no `next`, the next person at this screen starts fresh.
    await page.waitForURL(/\/login$/)

    await page.goBack()
    await expect(page).toHaveURL(/\/login(\?next=.*)?$/)
    await page.goto("/app/people")
    await expect(page).toHaveURL(/\/login\?next=/)
  })
})
