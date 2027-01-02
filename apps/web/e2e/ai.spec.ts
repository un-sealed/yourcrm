import { expect, test } from "@playwright/test"
import { stubWax } from "./wax-state"

/**
 * Ask-Your-CRM primary workflow (spec 34 §19).
 *
 * These assertions deliberately cover the three things the page must never
 * lose: the composer, the read-only promise, and an answer that says what it
 * looked up.
 *
 * The question at the end needs an AI endpoint. Without a real key, start the
 * stand-in (`bun packages/testing/src/ai-provider.ts`) and give the API
 * AI_BASE_URL=http://127.0.0.1:4390/v1, AI_API_KEY and AI_DEFAULT_MODEL.
 */

test("the assistant replaces the placeholder and offers a composer", async ({ page }) => {
  await stubWax(page, true)
  await page.goto("/app/ai")
  await expect(page.getByText("Coming soon")).toHaveCount(0)
  await expect(page.getByRole("heading", { name: "Wax", exact: true })).toBeVisible()
  await expect(page.getByLabel("Your question")).toBeVisible()
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible()
})

test("the empty state suggests a first question and the send button starts disabled", async ({
  page,
}) => {
  await stubWax(page, true)
  await page.goto("/app/ai")
  await expect(page.getByText("Ask Wax your first question")).toBeVisible()
  await expect(page.getByRole("button", { name: "Send" })).toBeDisabled()
})

test("the page states that the assistant is read-only", async ({ page }) => {
  await stubWax(page, true)
  await page.goto("/app/ai")
  await expect(page.getByText(/Read-only in this release/)).toBeVisible()
})

test("asking a question shows a pending turn and then an answer with its sources", async ({
  page,
}) => {
  // A real provider can take a minute, so this needs more than the 30s default.
  test.setTimeout(90_000)

  await page.goto("/app/ai")
  await page.getByLabel("Your question").fill("How many deals are in each stage?")
  await page.getByRole("button", { name: "Send" }).click()

  // Honest pending state: no fake streaming, but never a frozen button.
  await expect(page.getByRole("status")).toBeVisible()

  // Only an answer can be copied; a failure shows a sentence instead.
  await expect(page.getByRole("button", { name: "Copy answer" }).last()).toBeVisible({
    timeout: 60_000,
  })
  await expect(page.getByRole("status")).toHaveCount(0)
  // What it looked up can be opened, so that people can check the answer.
  await page
    .getByRole("button", { name: /^\d+ lookups?/ })
    .last()
    .click()
  await expect(
    page.getByRole("button", { name: /^\d+ lookups?/, expanded: true }).last(),
  ).toBeVisible()
})

test("the assistant is usable on a mobile viewport", async ({ page }) => {
  await stubWax(page, true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto("/app/ai")
  await expect(page.getByRole("heading", { name: "Wax", exact: true })).toBeVisible()
  await expect(page.getByLabel("Your question")).toBeVisible()
  await expect(page.getByRole("button", { name: "History" })).toBeVisible()
})
