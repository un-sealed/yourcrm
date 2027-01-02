import { expect, test as setup } from "@playwright/test"

import { MEMBER_STATE } from "./auth-state"

/**
 * Signs in once and saves the session for every member-facing spec.
 *
 * Before this existed the specs navigated straight to `/app/...` with a cold
 * context, so the shell rendered an empty signed-out workspace and every
 * data assertion failed. That was the single cause of ~25 failures, which is
 * why CI still carries `continue-on-error: true`.
 *
 * The login form is driven rather than the API called directly: it is the
 * flow users actually take, so a break in it should fail the suite loudly
 * instead of being bypassed by a fixture.
 *
 * Credentials come from `packages/database/src/seed.ts`. Override them when
 * the database predates the Unsealed rename (users seeded as
 * `admin@yourcrm.local`) or when pointing at another environment:
 *
 *   E2E_EMAIL=admin@yourcrm.local bunx playwright test
 */
const EMAIL = process.env.E2E_EMAIL ?? "admin@unsealed.local"
const PASSWORD = process.env.E2E_PASSWORD ?? "Password123!"

setup("sign in as the demo admin", async ({ page }) => {
  await page.goto("/login")

  // `exact` matters: the password field sits next to a "Show password"
  // toggle, so a substring match resolves to two elements.
  await page.getByLabel("Email", { exact: true }).fill(EMAIL)
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD)
  await page.getByRole("button", { name: "Log in" }).click()

  // A wrong password leaves you on /login with a generic message. Say so
  // here, or every downstream spec fails with an unrelated-looking error.
  await expect(
    page.getByText("Invalid email or password."),
    `Login rejected ${EMAIL}. Seed the database (\`bun run db:seed\`) or set E2E_EMAIL.`,
  ).toHaveCount(0)

  await page.waitForURL(/\/app\/dashboard/, { timeout: 15_000 })
  // The signed-out shell has no primary nav, so this proves a real session
  // rather than just a successful redirect.
  await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible()

  await page.context().storageState({ path: MEMBER_STATE })
})
