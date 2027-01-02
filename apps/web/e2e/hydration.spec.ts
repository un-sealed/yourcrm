import { expect, test } from "@playwright/test"

/**
 * On a slow device the navigation is ready, and has loaded who you are, long
 * before the page inside it is. The page must still start from what the server
 * sent, or React throws that away and reports error 418.
 */
test("pages start without a hydration error on a slow device", async ({ page }) => {
  test.setTimeout(120_000)
  const problems: string[] = []
  page.on("pageerror", (error) => problems.push(`${page.url()}: ${error.message}`))
  const browser = await page.context().newCDPSession(page)
  await browser.send("Emulation.setCPUThrottlingRate", { rate: 6 })
  for (const path of ["/app/people", "/app/deals", "/app/dashboard", "/app/ai", "/app/email"]) {
    await page.goto(path)
    await expect(page.getByRole("heading", { level: 1 }), path).toBeVisible()
    await page.waitForLoadState("networkidle")
  }
  expect(problems).toEqual([])
})
