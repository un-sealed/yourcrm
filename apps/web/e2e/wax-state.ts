import type { Page } from "@playwright/test"

/**
 * Whether an AI provider is connected depends on the server under test.
 * Specs about the pages themselves say which of the two they mean.
 */
export async function stubWax(page: Page, configured: boolean): Promise<void> {
  await page.route("**/api/v1/ai/provider", (route) =>
    route.fulfill({ json: { data: { configured, providerId: null, model: null, tools: [] } } }),
  )
  await page.route("**/api/v1/conversation-intelligence/status", async (route) => {
    const answer = await route.fetch()
    const body = (await answer.json()) as { data: Record<string, unknown> }
    await route.fulfill({ response: answer, json: { data: { ...body.data, configured } } })
  })
}
