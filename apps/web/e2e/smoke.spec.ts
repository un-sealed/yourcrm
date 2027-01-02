import { expect, test } from "@playwright/test"

/** Foundation smoke: shell renders and web<->API link is live. */
test("homepage says whether the service is up", async ({ page }) => {
  await page.goto("/")
  await expect(page.getByRole("heading", { name: "Unsealed CRM" })).toBeVisible()
  // "Up" means the web server reached the API, not just that the page loaded.
  await expect(page.getByTestId("service-status")).toContainText("Everything is up and running.")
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
  await page.goto("/app/people")
  await expect(page.getByText("Coming soon")).toHaveCount(0)
  await expect(page.getByRole("heading", { level: 1, name: "People" })).toBeVisible()

  await page.goto("/app/whatsapp")
  await expect(page.getByText("Coming soon")).toHaveCount(0)
  await expect(page.getByRole("heading", { name: "WhatsApp" })).toBeVisible()
})

test("tickets renders its own page", async ({ page }) => {
  await page.goto("/app/tickets")
  await expect(page.getByText("Coming soon")).toHaveCount(0)
  await expect(page.getByRole("heading", { name: "Tickets" })).toBeVisible()
})

test("an unknown page is a 404 inside the app shell", async ({ page }) => {
  for (const path of ["/app/not-a-real-module", "/app/deals/1/2/3"]) {
    const answer = await page.goto(path)
    expect(answer?.status(), path).toBe(404)
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible()
    // The navigation stays, so people can find their way back.
    await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible()
  }
  await page.getByRole("link", { name: "Back to dashboard" }).click()
  await expect(page).toHaveURL(/\/app\/dashboard$/)
})

test("old analytics links land on dashboards", async ({ page }) => {
  await page.goto("/app/analytics")
  await expect(page).toHaveURL(/\/app\/dashboards$/)
})

test("a field in a dialog keeps the focus while somebody types", async ({ page }) => {
  await page.goto("/app/api-webhooks")
  await page.getByRole("tab", { name: /API keys/ }).click()
  const open = page.getByRole("button", { name: "New API key" })
  await open.click()
  const dialog = page.getByRole("dialog")
  const name = dialog.getByLabel("Name")
  await name.click()
  // Key by key. fill() sets the text at once and would not notice a field that loses the focus.
  await page.keyboard.type("Zapier")
  await expect(name).toHaveValue("Zapier")
  await expect(name).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(dialog).toBeHidden()
  await expect(open).toBeFocused()
})
