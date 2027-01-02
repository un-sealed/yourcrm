import { expect, test } from "@playwright/test"

test("a webhook shows which of its events are no longer available", async ({ page }) => {
  // Nobody can subscribe to such an event any more, so the answer is made up.
  await page.route(/\/api\/v1\/api-webhooks\/subscriptions\?/, (route) =>
    route.fulfill({
      json: {
        data: [
          {
            id: "11111111-2222-4333-8444-555555555555",
            workspaceId: "11111111-1111-4111-8111-111111111111",
            name: "Old relay",
            targetUrl: "https://hooks.example.com/crm",
            eventNames: ["call.answered", "person.created"],
            active: true,
          },
        ],
        pagination: { nextCursor: null, limit: 100 },
      },
    }),
  )
  await page.goto("/app/api-webhooks")
  const events = page.getByRole("list", { name: "Subscribed events" })
  await expect(events.getByText("call.answered (not available)")).toBeVisible()
  await expect(events.getByText("person.created", { exact: true })).toBeVisible()
})
