import { expect, test, type Page } from "@playwright/test"

/**
 * Email, calling and WhatsApp are only offered where they can deliver.
 *
 * The API decides that (`GET /api/v1/integrations/channels`), and its answer
 * depends on the server and the workspace. These tests replace the answer, so
 * they check every state wherever they run.
 */

type State = Partial<{
  available: boolean
  status: string
  reason: string | null
  simulated: boolean
  connectable: boolean
}>

const READY = {
  available: true,
  status: "ready",
  reason: null,
  simulated: false,
  connectable: true,
}
const NOT_OFFERED = {
  available: false,
  status: "not_offered",
  reason: "It is not available yet.",
  simulated: false,
  connectable: false,
}
const NOT_CONNECTED = { ...NOT_OFFERED, status: "not_connected", connectable: true }

async function channels(page: Page, states: { email?: State; calling?: State; whatsapp?: State }) {
  await page.route("**/api/v1/integrations/channels", (route) =>
    route.fulfill({
      json: { data: { email: READY, calling: READY, whatsapp: READY, ...states } },
    }),
  )
}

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
  await channels(page, { calling: NOT_OFFERED, whatsapp: NOT_OFFERED })
  await page.goto("/app/email")
  const nav = page.getByRole("navigation").first()
  await expect(nav.getByRole("link", { name: "Email" })).toBeVisible()
  await expect(nav.getByRole("link", { name: /Calling|WhatsApp/ })).toHaveCount(0)
  expect(await paletteFinds(page, "Calling")).toBe(0)
  expect(await paletteFinds(page, "WhatsApp")).toBe(0)
})

test("a simulated channel stays, and says that nobody is reached", async ({ page }) => {
  await channels(page, { calling: { ...READY, simulated: true } })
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
  await channels(page, { calling: NOT_OFFERED })
  await page.goto("/app/calling")
  await expect(page.getByTestId("channel-notice-calling")).toContainText("Calling is not connected")
  await expect(page.getByRole("button", { name: "Click to call" })).toHaveCount(0)
  await page.getByRole("link", { name: "Log a call" }).first().click()
  await expect(page.getByLabel("From number", { exact: false })).toBeVisible()
})

test("writing an email points to connecting a mailbox first", async ({ page }) => {
  await channels(page, { email: NOT_CONNECTED })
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
