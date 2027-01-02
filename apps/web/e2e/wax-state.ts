import type { Page } from "@playwright/test"

/**
 * Whether an AI provider is connected depends on the server under test.
 * Specs about the pages themselves say which of the two they mean.
 */
export async function stubWax(page: Page, configured: boolean): Promise<void> {
  await page.route("**/api/v1/ai/provider", (route) =>
    route.fulfill({ json: { data: { configured, providerId: null, model: null, tools: [] } } }),
  )
  // Complete answers, without asking the server: a request that is still on its way when a test
  // ends fails the next one.
  await page.route("**/api/v1/conversation-intelligence/status", (route) =>
    route.fulfill({
      json: {
        data: {
          configured,
          providerId: null,
          model: null,
          maxSourceChars: 24_000,
          maxOutputTokens: 1_000,
          analysisTypes: ["summary", "sentiment", "action_items", "key_topics"],
          subjectTypes: ["email_thread", "call"],
          queued: true,
        },
      },
    }),
  )
}
