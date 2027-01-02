import { expect, test, type BrowserContext } from "@playwright/test"

import {
  appCode,
  expectMail,
  invite,
  linkFromMail,
  listen,
  logIn,
  newAddress,
  newMember,
  openAccountMenu,
  ownerBrowser,
  PASSWORD,
  signOut,
} from "./accounts-kit"

/**
 * Accounts from the first invitation to the last session, with links out of real mails. Needs a
 * mail catcher that the API sends to, see `playwright.config.ts`.
 */

test.setTimeout(60_000)

const DASHBOARD = "**/app/dashboard"
const NEW_PASSWORD = "Battery-Staple-7"

let owner: BrowserContext

test.beforeAll(async ({ browser }) => {
  owner = await ownerBrowser(browser)
})
test.afterAll(() => owner.close())

test.describe("invitations", () => {
  test("one is mailed, survives a mail scanner, and works once", async ({ page, browser }) => {
    const address = newAddress("ada")
    const settings = await owner.newPage()
    await settings.goto("/app/settings")
    await settings.getByRole("tab", { name: "Members" }).click()
    await settings.getByLabel("Email", { exact: true }).fill(address)
    await settings.getByRole("button", { name: "Send invite" }).click()
    await expect(settings.getByText(`We emailed an invitation to ${address}.`)).toBeVisible()
    // Whoever invites does not get to see the link of somebody else.
    await expect(settings.getByRole("button", { name: "Copy link" })).toHaveCount(0)
    const link = await linkFromMail(address, "invite")

    // Scanners open links in a real browser, but they press nothing.
    const scanner = await browser.newPage()
    await scanner.goto(link)
    await expect(scanner.getByRole("button", { name: "Create account and join" })).toBeVisible()

    const sent: string[] = []
    page.on("request", (request) => sent.push(`${request.url()} ${request.headers().referer}`))
    await page.goto(link)
    await expect(page.getByRole("heading", { name: /^Join / })).toBeVisible()
    await expect(page.getByText("invited you as a member.")).toBeVisible()
    const join = page.getByRole("button", { name: "Create account and join" })
    await page.getByLabel("Choose a password", { exact: true }).fill(PASSWORD)
    await page.getByLabel("Your name").fill("  ")
    await join.click()
    await expect(page.getByText("Enter your name.")).toBeVisible()
    await page.getByLabel("Your name").fill("Ada Lovelace")
    await join.click()
    await page.waitForURL(DASHBOARD)
    await expect((await openAccountMenu(page)).getByText(address)).toBeVisible()
    // The token travels in request bodies only. Addresses end up in logs.
    const token = new URL(link).hash.slice(1)
    expect(sent.filter((line) => line.includes(token))).toEqual([])
    // The link in the mail came to this address, which proves it is theirs.
    await expect(page.getByText("Confirm your email")).toHaveCount(0)

    await scanner.reload()
    await expect(scanner.getByRole("heading", { name: "This link was already used" })).toBeVisible()
    await scanner.close()
    await settings.close()
  })

  test("two people racing for one: one gets in, the other is told", async ({ browser }) => {
    const link = await invite(owner, newAddress("race"))
    const pages = await Promise.all([browser.newPage(), browser.newPage()])
    for (const [index, page] of pages.entries()) {
      await page.goto(link)
      await page.getByLabel("Your name").fill(`Racer ${index}`)
      await page.getByLabel("Choose a password", { exact: true }).fill(PASSWORD)
    }
    await Promise.all(
      pages.map((page) => page.getByRole("button", { name: "Create account and join" }).click()),
    )
    const ends = await Promise.all(
      pages.map((page) =>
        Promise.race([
          page.waitForURL(DASHBOARD).then(() => "in"),
          page
            .getByRole("heading", { name: "This link was already used" })
            .waitFor()
            .then(() => "told"),
        ]),
      ),
    )
    expect(ends.sort()).toEqual(["in", "told"])
    await Promise.all(pages.map((page) => page.close()))
  })

  test("somebody signed in with another address gets out of it on the same page", async ({
    browser,
  }) => {
    const invited = await newMember(browser, owner, "Grace")
    // Removed first: now the address has an account, but no place in the workspace.
    await invited.post("/api/v1/settings/members/leave", {})
    const link = await invite(owner, invited.address, "viewer").then(() =>
      linkFromMail(invited.address, "invite", 2),
    )

    const other = await newMember(browser, owner, "Alan")
    const page = await other.context.newPage()
    await page.goto(link)
    await expect(
      page.getByRole("heading", { name: "This invitation is for someone else" }),
    ).toBeVisible()
    await page.getByRole("button", { name: "Sign out and continue" }).click()
    await expect(page.getByLabel("Email", { exact: true })).toHaveValue(invited.address)
    await page.getByLabel("Password", { exact: true }).fill("not the password")
    await page.getByRole("button", { name: "Log in and join" }).click()
    await expect(page.getByText("Invalid email or password.")).toBeVisible()
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD)
    await page.getByRole("button", { name: "Log in and join" }).click()
    await page.waitForURL(DASHBOARD)
    await expect((await openAccountMenu(page)).getByText("Workspace viewer")).toBeVisible()
    await Promise.all([invited.context.close(), other.context.close()])
  })
})

test("a forgotten password: the newest link works, once, and ends every session", async ({
  page,
  browser,
}) => {
  const { address, context } = await newMember(browser, owner, "Hedy")
  const elsewhere = await context.newPage()
  await elsewhere.goto("/app/people")

  await page.goto("/login")
  await page.getByRole("link", { name: "Forgot password?" }).click()
  await expect(page.getByRole("heading", { name: "Reset your password" })).toBeVisible()
  await page.getByLabel("Email", { exact: true }).fill(address)
  await page.getByRole("button", { name: "Send link" }).click()
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible()
  const older = await linkFromMail(address, "reset-password")
  await page.getByRole("button", { name: "Try another address" }).click()
  await page.getByRole("button", { name: "Send link" }).click()
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible()
  const newest = await linkFromMail(address, "reset-password", 2)

  await page.goto(older)
  await expect(page.getByRole("heading", { name: "There is a newer link" })).toBeVisible()
  // Only the part behind the "#" differs, so the browser does not load the page again.
  await page.goto(newest)
  await expect(page.getByText(address)).toBeVisible()
  await page.getByLabel("New password", { exact: true }).fill(NEW_PASSWORD)
  await page.getByRole("button", { name: "Save new password" }).click()
  await expect(page.getByRole("heading", { name: "Your password is changed" })).toBeVisible()
  await expectMail(address, /password/i)

  await elsewhere.reload()
  await expect(elsewhere).toHaveURL(/\/login\?next=%2Fapp%2Fpeople/)
  await elsewhere.goto(newest)
  await expect(elsewhere.getByRole("heading", { name: "This link was already used" })).toBeVisible()

  await page.getByRole("link", { name: "Log in" }).click()
  await logIn(page, address)
  await expect(page.getByText("Invalid email or password.")).toBeVisible()
  await logIn(page, address, NEW_PASSWORD)
  await page.waitForURL(DASHBOARD)
  await context.close()
})

test("two-step sign-in: set up, log in with a code or a recovery code, turn off", async ({
  browser,
}) => {
  const { address, context } = await newMember(browser, owner, "Mary")
  const page = await context.newPage()
  await page.goto("/app/dashboard")
  await (await openAccountMenu(page)).getByRole("menuitem", { name: "Your account" }).click()
  const section = page.getByRole("region", { name: "Two-step sign-in" })

  await section.getByRole("button", { name: "Turn on" }).click()
  await section.getByLabel("Your password", { exact: true }).fill(PASSWORD)
  await section.getByRole("button", { name: "Continue" }).click()
  await expect(section.getByRole("img", { name: "QR code" })).toBeVisible()
  const key = (await section.locator("pre").textContent())!
  await section.getByLabel("Code", { exact: true }).fill("000000")
  await section.getByRole("button", { name: "Turn on" }).click()
  await expect(section.getByRole("alert")).toBeVisible()
  await section.getByLabel("Code", { exact: true }).fill(appCode(key))
  await section.getByRole("button", { name: "Turn on" }).click()
  const list = section.getByRole("list", { name: "Recovery codes" })
  await expect(list.getByRole("listitem")).toHaveCount(10)
  const recoveryCodes = await list.getByRole("listitem").allTextContents()
  await section.getByRole("button", { name: "I saved them" }).click()
  await expect(section.getByText("10 recovery codes left.")).toBeVisible()

  await signOut(page)
  await logIn(page, address)
  await expect(page.getByRole("heading", { name: "Enter your code" })).toBeVisible()
  // The password alone opens nothing.
  expect((await context.request.get("/api/v1/auth/me")).status()).toBe(401)
  await page.getByLabel("Code", { exact: true }).fill("000000")
  await page.getByRole("button", { name: "Log in" }).click()
  await expect(page.getByText("That code is not right.")).toBeVisible()
  await page.getByLabel("Code", { exact: true }).fill(appCode(key, 1))
  await page.getByRole("button", { name: "Log in" }).click()
  await page.waitForURL(DASHBOARD)

  await signOut(page)
  await logIn(page, address)
  await page.getByRole("button", { name: "Use a recovery code" }).click()
  await page.getByLabel("Recovery code", { exact: true }).fill(recoveryCodes[0]!)
  await page.getByRole("button", { name: "Log in" }).click()
  await page.waitForURL(DASHBOARD)

  await page.goto("/app/settings/account")
  await expect(section.getByText("9 recovery codes left.")).toBeVisible()
  await section.getByRole("button", { name: "Turn off" }).click()
  await section.getByLabel("Your password", { exact: true }).fill(PASSWORD)
  await section.getByLabel("Code", { exact: true }).fill(recoveryCodes[1]!)
  await section.getByRole("button", { name: "Turn off" }).click()
  await expect(section.getByRole("button", { name: "Turn on" })).toBeVisible()
  await context.close()
})

test("switching workspaces leaves nothing of the old one in any tab", async ({ browser }) => {
  const { context, post } = await newMember(browser, owner, "Radia", "admin")
  const lastName = `Zanzibar-${crypto.randomUUID().slice(0, 8)}`
  await post("/api/v1/people", { firstName: "Old", lastName })
  const [first, second, asleep] = [
    await context.newPage(),
    await context.newPage(),
    await context.newPage(),
  ]
  // Stands for a tab the browser had put to sleep, so it never hears from the others.
  await asleep.addInitScript(() => Reflect.deleteProperty(window, "BroadcastChannel"))
  for (const tab of [first, second, asleep]) {
    await tab.goto(`/app/people?q=${lastName}`)
    await expect(tab.getByText(lastName).first()).toBeVisible()
  }
  await second.getByText(lastName).first().click()
  await second.waitForURL(/\/app\/people\/[0-9a-f-]{36}/)
  const recent = second.getByRole("navigation", { name: "Primary" }).getByText(lastName)
  await expect(recent).toBeVisible()

  const name = `Second ${lastName.slice(-8)}`
  await (await openAccountMenu(first)).getByRole("menuitem", { name: "Create a workspace" }).click()
  await first.getByLabel("Workspace name").fill(name)
  await first.getByRole("button", { name: "Create workspace" }).click()

  for (const tab of [first, second]) {
    await tab.waitForURL(DASHBOARD)
    await expect(tab.getByText(name).first()).toBeVisible()
    await expect(tab.getByText(lastName)).toHaveCount(0)
  }
  // The sleeping tab still shows the old workspace until it asks for something.
  await asleep.getByRole("link", { name: "Companies" }).first().click()
  await asleep.waitForURL(DASHBOARD)
  await expect(asleep.getByText(lastName)).toHaveCount(0)

  // Neither the back button nor the address brings a record of the old workspace back.
  await second.goBack()
  await expect(second.getByText(name).first()).toBeVisible()
  await expect(second.getByText(lastName)).toHaveCount(0)

  // And back again, from the other tab.
  const menu = await openAccountMenu(second)
  await expect(menu.getByRole("menuitem", { name }).getByText("You are here")).toBeVisible()
  await menu
    .getByRole("menuitem")
    .filter({ hasNotText: "You are here" })
    .filter({ hasText: "Demo" })
    .click()
  for (const tab of [first, second]) {
    await tab.waitForURL(DASHBOARD)
    await expect(tab.getByText(name)).toHaveCount(0)
  }
  await first.goto(`/app/people?q=${lastName}`)
  await expect(first.getByText(lastName).first()).toBeVisible()
  await context.close()
})

test("a removed member is disconnected at once and cannot connect again", async ({ browser }) => {
  const { address, context } = await newMember(browser, owner, "Barbara")
  const live = await listen(context)
  expect(live.opened).toBe(true)

  const settings = await owner.newPage()
  await settings.goto("/app/settings")
  await settings.getByRole("tab", { name: "Members" }).click()
  const row = settings.getByRole("row").filter({ hasText: address })
  await row.getByRole("button", { name: "Deactivate" }).click()
  const dialog = settings.getByRole("dialog", { name: "Deactivate this member?" })
  await dialog.getByRole("button", { name: "Deactivate" }).click()
  await expect(row.getByRole("button", { name: "Reactivate" })).toBeVisible()

  expect(await live.ending()).toBe(4000)
  expect((await listen(context)).opened).toBe(false)
  await settings.close()
  await context.close()
})

test("a new person confirms the address, and later changes it", async ({ page, context }) => {
  const address = newAddress("joan")
  await page.goto("/signup")
  await page.getByLabel("Name", { exact: true }).fill("Joan Clarke")
  await page.getByLabel("Work email").fill(address)
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD)
  await page.getByRole("button", { name: "Create workspace" }).click()
  await page.waitForURL(DASHBOARD)
  await expect(page.getByText("Confirm your email to invite people")).toBeVisible()

  const mail = await context.newPage()
  await mail.goto(await linkFromMail(address, "verify-email"))
  await mail.getByRole("button", { name: "Confirm email" }).click()
  await expect(mail.getByRole("heading", { name: "Email confirmed" })).toBeVisible()
  // What the browser says when somebody comes back to the tab.
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange", { bubbles: true })),
  )
  await expect(page.getByText("Confirm your email to invite people")).toHaveCount(0)

  const changed = newAddress("joan.new")
  await page.goto("/app/settings/account")
  const section = page.getByRole("region", { name: "Email", exact: true })
  await section.getByLabel("New email").fill(changed)
  await section.getByLabel("Your password", { exact: true }).fill(PASSWORD)
  await section.getByRole("button", { name: "Change email" }).click()
  await expect(section.getByText(changed)).toBeVisible()
  await expectMail(address, /email|address/i)
  await mail.goto(await linkFromMail(changed, "verify-email"))
  await mail.getByRole("button", { name: "Confirm email" }).click()
  await expect(mail.getByRole("heading", { name: "Your email is changed" })).toBeVisible()
  await page.reload()
  await expect(section.getByText(changed)).toBeVisible()
  await expect(section.getByText(address)).toHaveCount(0)
})
