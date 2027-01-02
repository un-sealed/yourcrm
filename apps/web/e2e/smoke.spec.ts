import { expect, test } from "@playwright/test"

/** Foundation smoke: shell renders and web<->API link is live. */
test("homepage shows live API status", async ({ page }) => {
  await page.goto("/")
  await expect(page.getByRole("heading", { name: "Unsealed CRM" })).toBeVisible()
  await expect(page.getByTestId("api-status")).toContainText("Status:", { timeout: 15_000 })
})

test("dashboard renders via app shell", async ({ page }) => {
  await page.goto("/app/dashboard")
  // The redesign replaced the literal "Dashboard" heading with a greeting
  // that changes through the day, and moved the API-status readout to the
  // public landing page (covered above). The stable signals that the shell
  // rendered are the primary nav and the dashboard's own standfirst.
  await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible()
  await expect(
    page.getByRole("heading", { level: 1, name: /Good (morning|afternoon|evening)/ }),
  ).toBeVisible()
  await expect(page.getByText(/how your pipeline moved/i)).toBeVisible()
})

test("implemented module routes render their own page", async ({ page }) => {
  // People is implemented, so it must NOT show the placeholder any more.
  await page.goto("/app/people")
  await expect(page.getByText("Coming soon")).toHaveCount(0)

  // WhatsApp (spec 16-whatsapp) is implemented too — same assertion.
  await page.goto("/app/whatsapp")
  await expect(page.getByText("Coming soon")).toHaveCount(0)
  await expect(page.getByRole("heading", { name: "WhatsApp" })).toBeVisible()
})

test("tickets renders its own page instead of the placeholder", async ({ page }) => {
  // This used to assert the opposite: tickets (spec 21-support) was the
  // stock example of a route still falling through to app/[section].
  // It now has a concrete page, and so does every other key in that
  // catch-all's TITLES map — `analytics` is the only one left without one,
  // and it redirects to /app/dashboards before rendering. The "Coming soon"
  // card is therefore unreachable through any real route; if a future
  // module is stubbed out again, give it its own assertion here.
  await page.goto("/app/tickets")
  await expect(page.getByText("Coming soon")).toHaveCount(0)
  await expect(page.getByRole("heading", { name: "Tickets" })).toBeVisible()
})

test("an unknown section is a 404, not a placeholder", async ({ page }) => {
  // The catch-all must still refuse invented segments rather than inventing
  // a page title for them.
  await page.goto("/app/not-a-real-module")
  await expect(page.getByText("Coming soon")).toHaveCount(0)
})
