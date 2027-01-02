import { expect, test } from "@playwright/test"

import { EMAIL, PASSWORD } from "./auth-state"

/** The sign-in guard, seen by someone without a session. */

const nextOf = (url: string) => new URL(url).searchParams.get("next")

/** An address by what it means: Next writes a query its own way (`%20` becomes `+`). */
const address = (path: string | null) => {
  const url = new URL(path ?? "", "http://any.example")
  return { path: url.pathname, query: [...url.searchParams] }
}

for (const path of [
  "/app",
  "/app/deals?stage=won&q=a%20b",
  "/app/no-such-page",
  "/admin/ai",
  "/onboarding",
]) {
  test(`${path} asks to sign in first and remembers the address`, async ({ page }) => {
    const answer = await page.request.get(path, { maxRedirects: 0 })
    // A real redirect: the app shell never reaches a visitor without a session.
    expect(answer.status()).toBe(307)

    await page.goto(path)
    await expect(page).toHaveURL(/\/login\?next=/)
    expect(address(nextOf(page.url()))).toEqual(address(path))
    await expect(page.getByRole("heading", { name: "Log in to Unsealed CRM" })).toBeVisible()
    await expect(page.getByRole("navigation", { name: "Primary" })).toHaveCount(0)
  })
}

test("signing in leads back to the page that was asked for", async ({ page }) => {
  await page.goto("/app/people?q=ada")
  // The address survives a detour to the sign-up page.
  await page.getByRole("link", { name: "Sign up" }).click()
  await expect(page.getByRole("heading", { name: "Create your workspace" })).toBeVisible()
  await page.getByRole("link", { name: "Log in" }).click()
  await expect(page.getByRole("heading", { name: "Log in to Unsealed CRM" })).toBeVisible()

  await page.getByLabel("Email", { exact: true }).fill(EMAIL)
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD)
  await page.getByRole("button", { name: "Log in" }).click()
  await expect(page).toHaveURL(/\/app\/people\?q=ada$/)
  await expect(page.getByRole("heading", { level: 1, name: "People" })).toBeVisible()
})

test("a wrong password keeps people on the form with a plain message", async ({ page }) => {
  await page.goto("/login?next=/app/deals")
  await page.getByLabel("Email", { exact: true }).fill("nobody@unsealed.local")
  await page.getByLabel("Password", { exact: true }).fill("not-the-password")
  await page.getByRole("button", { name: "Log in" }).click()
  await expect(page.getByText("Invalid email or password.")).toBeVisible()
  await expect(page.getByRole("button", { name: "Log in" })).toBeEnabled()
  expect(nextOf(page.url())).toBe("/app/deals")
})

test("too many attempts are not called a wrong password", async ({ page }) => {
  // The API says how long, and the page repeats it.
  const message = "Too many login attempts. Wait ten minutes, then try again."
  await page.route("**/api/v1/auth/login", (route) =>
    route.fulfill({ status: 429, json: { error: { code: "RATE_LIMITED", message } } }),
  )
  await page.goto("/login")
  await page.getByLabel("Email", { exact: true }).fill(EMAIL)
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD)
  await page.getByRole("button", { name: "Log in" }).click()
  await expect(page.getByText(message)).toBeVisible()
  await expect(page.getByText("Invalid email or password.")).toHaveCount(0)
})

for (const next of [
  "https://evil.example/",
  "//evil.example",
  "/\\evil.example",
  "javascript:alert(1)",
]) {
  test(`?next=${next} is ignored`, async ({ page }) => {
    await page.goto(`/login?next=${encodeURIComponent(next)}`)
    // The form drops it at once; nothing on the page still points there.
    await expect(page.getByRole("link", { name: "Sign up" })).toHaveAttribute("href", "/signup")
  })
}

test("an unsubscribe link that was cut short is called invalid", async ({ page }) => {
  await page.route("**/api/v1/marketing/unsubscribe", (route) =>
    route.fulfill({ status: 400, json: { error: { code: "BAD_REQUEST", message: "x" } } }),
  )
  await page.goto("/unsubscribe?token=cut")
  // Next has an (empty) alert of its own.
  await expect(page.getByRole("alert").filter({ hasText: "no longer valid" })).toBeVisible()
})

test("public pages and the customer portal stay out of the member sign-in", async ({ page }) => {
  for (const path of ["/", "/signup", "/portal/login", "/unsubscribe?token=x", "/book/unknown"]) {
    await page.goto(path)
    await page.waitForLoadState("networkidle")
    expect(new URL(page.url()).pathname).toBe(new URL(path, page.url()).pathname)
  }
  // The portal has a session, and a sign-in page, of its own.
  await page.goto("/portal/invoices")
  await page.waitForURL("**/portal/login")
})
