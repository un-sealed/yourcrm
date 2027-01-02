import { expect, test, type Page } from "@playwright/test"
import { NOT_CONNECTED, NOT_OFFERED, READY, stubChannels } from "./channel-states"

/**
 * Email, calling and WhatsApp are only offered where they can deliver.
 *
 * The API decides that (`GET /api/v1/integrations/channels`), and its answer
 * depends on the server and the workspace. These tests replace the answer, so
 * they check every state wherever they run.
 */

async function paletteFinds(page: Page, name: string): Promise<number> {
  await page.keyboard.press("Control+k")
  const palette = page.getByRole("dialog", { name: "Command palette" })
  await palette.getByRole("textbox").fill(name)
  // Something else has to match first, or an empty list could simply be a slow one.
  await expect(palette.getByRole("link").or(palette.getByText(/No/)).first()).toBeVisible()
  const found = await palette.getByRole("link", { name: new RegExp(name) }).count()
  await page.keyboard.press("Escape")
  return found
}

test("without a provider, calling and WhatsApp leave the navigation and the palette", async ({
  page,
}) => {
  await stubChannels(page, { calling: NOT_OFFERED, whatsapp: NOT_OFFERED })
  await page.goto("/app/email")
  const nav = page.getByRole("navigation").first()
  await expect(nav.getByRole("link", { name: "Email" })).toBeVisible()
  await expect(nav.getByRole("link", { name: /Calling|WhatsApp/ })).toHaveCount(0)
  expect(await paletteFinds(page, "Calling")).toBe(0)
  expect(await paletteFinds(page, "WhatsApp")).toBe(0)
})

test("a simulated channel stays, and says that nobody is reached", async ({ page }) => {
  await stubChannels(page, { calling: { ...READY, simulated: true } })
  await page.goto("/app/calling")
  await expect(page.getByTestId("channel-notice-calling")).toContainText("nobody is called")
  await expect(
    page.getByRole("navigation").first().getByRole("link", { name: "Calling (simulated)" }),
  ).toBeVisible()
  expect(await paletteFinds(page, "Calling")).toBe(1)
})

test("calling without a phone service explains itself, and logging a call still works", async ({
  page,
}) => {
  await stubChannels(page, { calling: NOT_OFFERED })
  await page.goto("/app/calling")
  await expect(page.getByTestId("channel-notice-calling")).toContainText("Calling is not connected")
  await expect(page.getByRole("button", { name: "Click to call" })).toHaveCount(0)
  await page.getByRole("link", { name: "Log a call" }).first().click()
  await expect(page.getByLabel("From number", { exact: false })).toBeVisible()
})

test("writing an email points to connecting a mailbox first", async ({ page }) => {
  await stubChannels(page, { email: NOT_CONNECTED })
  await page.goto("/app/email")
  await expect(page.getByRole("link", { name: "Compose" })).toHaveCount(0)

  await page.goto("/app/email/new")
  await expect(page.getByTestId("channel-unavailable-email")).toContainText(
    "Email is not connected",
  )
  await expect(page.getByRole("button", { name: "Send" })).toHaveCount(0)
  await page.getByRole("link", { name: "Connect a mailbox" }).click()
  await expect(page).toHaveURL(/\/app\/integrations$/)
})

test("the connect form asks for what the provider needs, and shows its refusal", async ({
  page,
}) => {
  await page.goto("/app/integrations")
  const card = page.getByRole("article").filter({ hasText: "Mail server (SMTP)" })
  await card.getByRole("button", { name: "Connect", exact: true }).click()
  const form = page.getByRole("dialog")
  await expect(form.getByLabel("Mail server", { exact: false }).first()).toBeVisible()
  await expect(form.getByLabel("Port", { exact: false })).toHaveValue("587")
  await expect(form.getByText(/JSON/)).toHaveCount(0)

  let sent: { config?: Record<string, unknown> } = {}
  await page.route("**/api/v1/integrations", async (route) => {
    if (route.request().method() !== "POST") return route.continue()
    sent = route.request().postDataJSON() as typeof sent
    await route.fulfill({
      status: 502,
      json: {
        error: {
          code: "INTEGRATION_CONNECT_FAILED",
          message: "The mail server refused the login.",
        },
      },
    })
  })
  // Key by key: a dialog that moves the focus while somebody types would lose all but one letter.
  await form.locator("#integration-config-host").pressSequentially("smtp.example.com")
  await form.locator("#integration-config-fromAddress").fill("hello@example.com")
  await form.locator("#integration-secret").fill("not-the-password")
  await form.getByRole("button", { name: "Connect" }).click()
  await expect(form.getByRole("alert")).toHaveText(/The mail server refused the login\./)
  expect(sent.config).toEqual({
    host: "smtp.example.com",
    port: 587,
    security: "starttls",
    fromAddress: "hello@example.com",
  })
})

test("the settings of a connection that never worked ask for the secret", async ({ page }) => {
  // The API keeps the settings of a refused attempt and not its password.
  await page.route("**/api/v1/integrations?*", (route) =>
    route.fulfill({
      json: {
        data: [
          {
            id: "5b0f3f5e-6f0b-4f0e-9d55-0d4c3f1f2a10",
            providerId: "smtp",
            displayName: "Team mailbox",
            status: "error",
            authKind: "api_key",
            config: { host: "smtp.example.com", port: 587, fromAddress: "hello@example.com" },
            lastError: "The mail server refused the login.",
            connectedAt: null,
          },
        ],
        pagination: { nextCursor: null, limit: 100 },
      },
    }),
  )
  await page.goto("/app/integrations")
  const card = page.getByRole("article").filter({ hasText: "Team mailbox" })
  await card.getByRole("button", { name: "Settings", exact: true }).click()
  const form = page.getByRole("dialog")
  await expect(form.locator("#integration-secret")).toHaveAttribute("required", "")
  await expect(form.getByText("Leave it empty to keep the current one.")).toHaveCount(0)
  await expect(form.getByText(/Enter it again/)).toBeVisible()
})

test("when nobody can say whether email works, the page says so and asks again", async ({
  page,
}) => {
  const question = "**/api/v1/integrations/channels"
  await page.route(question, (route) =>
    route.fulfill({
      status: 503,
      json: { error: { code: "DATABASE_UNAVAILABLE", message: "Try again in a moment." } },
    }),
  )
  await page.goto("/app/email")
  const notice = page.getByTestId("channel-notice-email")
  // The app asks a few times by itself before it gives up.
  await expect(notice).toContainText("Could not check your mailbox", { timeout: 20_000 })
  await expect(page.getByText(/Once a mailbox is connected/)).toHaveCount(0)

  await page.unroute(question)
  await stubChannels(page)
  await notice.getByRole("button", { name: "Try again" }).click()
  await expect(notice).toHaveCount(0)
  await expect(page.getByRole("link", { name: "Compose" }).first()).toBeVisible()
})
