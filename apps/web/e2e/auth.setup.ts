import { expect, test as setup } from "@playwright/test"

import { EMAIL, MEMBER_STATE, PASSWORD } from "./auth-state"

/**
 * Signs in once and saves the session for every member-facing spec.
 *
 * The login form is driven rather than the API called directly: it is the
 * flow users actually take, so a break in it should fail the suite loudly
 * instead of being bypassed by a fixture.
 */
setup("sign in as the demo owner", async ({ page }) => {
  await page.goto("/login")

  // `exact` matters: the password field sits next to a "Show password"
  // toggle, so a substring match resolves to two elements.
  await page.getByLabel("Email", { exact: true }).fill(EMAIL)
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD)

  // Waiting for the API's own answer names the real problem. Without it a
  // wrong password shows up as every later spec failing for no visible reason.
  const [answer] = await Promise.all([
    page.waitForResponse((response) => response.url().endsWith("/api/v1/auth/login")),
    page.getByRole("button", { name: "Log in" }).click(),
  ])
  expect(
    answer.status(),
    `Login as ${EMAIL} was refused. Seed the database (\`bun run db:seed\`) or set E2E_EMAIL and E2E_PASSWORD.`,
  ).toBe(200)

  await page.waitForURL("**/app/dashboard")
  // The account menu names the person the API recognises from the cookie, so
  // this proves a working session and not just a page that opened.
  await page.getByRole("button", { name: /^Account menu for / }).click()
  await expect(page.getByRole("menu").getByText(EMAIL)).toBeVisible()

  await page.context().storageState({ path: MEMBER_STATE })
})
