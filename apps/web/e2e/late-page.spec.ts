import { expect, test } from "@playwright/test"

/**
 * React takes over the HTML of a page part by part. On a slow device the frame around the page has
 * loaded the signed-in user before React reaches the page itself. The page must start out like its
 * HTML all the same; otherwise React throws it away and builds it again (error 418).
 */
for (const path of ["/app/deals", "/app/people", "/app/companies"]) {
  test(`${path} stays in place on a slow device`, async ({ page }) => {
    const errors: string[] = []
    page.on("pageerror", (error) => errors.push(error.message))
    const browser = await page.context().newCDPSession(page)
    await browser.send("Emulation.setCPUThrottlingRate", { rate: 6 })
    await page.goto(path)
    // Only people who may add something get this button, so the page knows who is signed in.
    await expect(page.getByText(/^New (deal|person|company)$/).first()).toBeVisible()
    expect(errors).toEqual([])
  })
}
