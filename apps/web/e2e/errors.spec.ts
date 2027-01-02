import { expect, test, type Page, type Request } from "@playwright/test"

/**
 * What people see when something breaks, and what reaches us about it.
 *
 * The service worker is off: it would answer requests for parts of the app
 * before these tests can make them fail.
 */
test.use({ serviceWorkers: "block" })

/** The code shown on an error or "not found" page. */
function shownCode(page: Page) {
  return page.getByText(/tell us this code:/).locator("span")
}

function crashReports(page: Page): Request[] {
  const reports: Request[] = []
  page.on("request", (request) => {
    if (request.url().includes("/api/v1/client-errors")) reports.push(request)
  })
  return reports
}

/** An answer no page expects, with a name in it that must not travel any further. */
async function breakPeople(page: Page) {
  await page.route("**/api/v1/people?*", (route) =>
    route.fulfill({ json: { data: null, pagination: { nextCursor: null, limit: 25 } } }),
  )
}

test("a page that breaks says so in plain words, and its code is the one we receive", async ({
  page,
}) => {
  const reports = crashReports(page)
  await breakPeople(page)
  await page.goto("/app/people?q=ada@example.com")

  await expect(page.getByText("Something went wrong loading people.")).toBeVisible()
  await expect(page.getByText(/Cannot read|undefined|null/)).toHaveCount(0)
  // The navigation is still there, so nobody is stuck.
  await expect(page.getByRole("link", { name: "Dashboard" }).first()).toBeVisible()

  const code = (await shownCode(page).textContent())?.trim()
  expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/)
  const report = reports.find((request) => request.headers()["x-request-id"] === code)
  expect(report).toBeDefined()
  expect((await report!.response())?.status()).toBe(202)

  // Nothing about the person: no session, no search, no address of the page beyond its path.
  expect(await report!.headerValue("cookie")).toBeNull()
  const body = report!.postDataJSON() as { path: string; message: string }
  expect(body.path).toBe("/app/people")
  expect(report!.postData()).not.toContain("ada@example.com")
})

test("trying again brings the page back once the cause is gone", async ({ page }) => {
  await breakPeople(page)
  await page.goto("/app/people")
  await expect(page.getByText("Something went wrong loading people.")).toBeVisible()
  await page.unroute("**/api/v1/people?*")
  await page.getByRole("button", { name: "Try again" }).click()
  await expect(page.getByRole("heading", { level: 1, name: "People" })).toBeVisible()
})

test("after a deploy a page loads the new version by itself, once", async ({ page }) => {
  await page.goto("/app/dashboard")
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
  // The heading comes with the HTML. The page has to have all its own files before others vanish.
  await page.waitForLoadState("networkidle")

  let gone = true
  let loads = 0
  page.on("request", (request) => {
    if (request.isNavigationRequest() && request.resourceType() === "document") {
      loads++
      gone = false
    }
  })
  await page.route("**/_next/static/chunks/**", (route) =>
    gone ? route.fulfill({ status: 404, body: "" }) : route.continue(),
  )
  const open = async (name: string) => {
    const palette = page.getByRole("dialog", { name: "Command palette" })
    // The shortcut works only once React has taken the page over, and the heading is there before.
    await expect(async () => {
      if (!(await palette.isVisible())) await page.keyboard.press("Control+k")
      await expect(palette).toBeVisible({ timeout: 500 })
    }).toPass()
    await palette.getByRole("textbox").fill(name)
    await palette.getByRole("link", { name, exact: true }).click()
  }

  await open("Customer success")
  await expect.poll(() => loads).toBe(1)
  await expect(page.getByRole("heading", { level: 1, name: "Customer success" })).toBeVisible()
  await page.waitForLoadState("networkidle")

  // Still broken right after that reload: the page has to speak instead of reloading forever.
  gone = true
  await open("Reports")
  await expect(page.getByText("This page could not be shown.", { exact: false })).toBeVisible()
  await expect(shownCode(page)).toHaveText(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/)
  expect(loads).toBe(1)
})

test("an unknown address answers 404 with a code of its own", async ({ page }) => {
  const codes: string[] = []
  for (const address of ["/no-such-page", "/app/no-such-page"]) {
    const response = await page.goto(address)
    expect(response?.status()).toBe(404)
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible()
    await expect(shownCode(page)).toHaveText(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/)
    codes.push((await shownCode(page).textContent())!)
  }
  expect(new Set(codes).size).toBe(2)
})
