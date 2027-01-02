import { expect, test } from "@playwright/test"
import { NOT_CONNECTED, stubChannels } from "./channel-states"
import { stubWax } from "./wax-state"

/**
 * On a slow device the navigation is ready, and has loaded who you are, what Wax can do and which
 * channels work, long before the page inside it is. The page must still start from what the server
 * sent, or React throws that away and reports error 418. `late-page.spec.ts` checks the lists.
 *
 * Each text is there only once the page has used one of those shared answers.
 */
for (const [path, text] of [
  ["/app/dashboard", /^Good (morning|afternoon|evening), /],
  ["/app/ai", "Wax is not set up yet"],
  ["/app/email", "Email is not connected"],
] as const) {
  test(`${path} starts from the server's HTML on a slow device`, async ({ page }) => {
    test.setTimeout(60_000)
    const problems: string[] = []
    page.on("pageerror", (error) => problems.push(error.message))
    await stubChannels(page, { email: NOT_CONNECTED })
    await stubWax(page, false)
    const browser = await page.context().newCDPSession(page)
    await browser.send("Emulation.setCPUThrottlingRate", { rate: 6 })
    await page.goto(path)
    await expect(page.getByText(text).first()).toBeVisible({ timeout: 30_000 })
    expect(problems).toEqual([])
  })
}
