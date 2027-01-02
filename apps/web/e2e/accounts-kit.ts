import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test"

import { totpCode, totpStepAt } from "../../../packages/auth/src/totp"
import { createMailCatcher } from "../../../packages/mailer/src/testing/mail-catcher"
import { EMAIL, PASSWORD as OWNER_PASSWORD } from "./auth-state"

/**
 * People for the account specs. Each test makes its own with fresh addresses, so tests can run
 * again and again on one database, and reads their links out of mail that was really sent.
 */

export const PASSWORD = "Correct-Horse-9"

const mailbox = createMailCatcher(process.env.TEST_MAIL_CATCHER_URL ?? "http://localhost:8025")

const baseURL = () => process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000"

/** The API answers requests that change something only when they come from the app's own pages. */
const fromOurPage = () => ({ origin: new URL(baseURL()).origin })

export function newAddress(name: string): string {
  return `${name}.${crypto.randomUUID().slice(0, 8)}@example.com`
}

type LinkPage = "invite" | "reset-password" | "verify-email"

/** The link to `page` in the `nth` mail that has one. Waits for the mail. */
export async function linkFromMail(address: string, page: LinkPage, nth = 1): Promise<string> {
  const pattern = new RegExp(`https?://\\S+/${page}#[\\w-]{43}`)
  let links: string[] = []
  await expect
    .poll(
      async () => {
        const mails = await mailbox.mailTo(address)
        links = mails.flatMap((mail) => mail.text.match(pattern)?.[0] ?? [])
        return links.length
      },
      { message: `${nth} mail(s) to ${address} with a link to /${page}`, timeout: 10_000 },
    )
    .toBeGreaterThanOrEqual(nth)
  return links[nth - 1]!
}

export async function expectMail(address: string, subject: RegExp): Promise<void> {
  await expect
    .poll(async () => (await mailbox.mailTo(address)).map((mail) => mail.subject), {
      timeout: 10_000,
    })
    .toContainEqual(expect.stringMatching(subject))
}

/** A browser of their own, already signed in as the demo owner. */
export async function ownerBrowser(browser: Browser): Promise<BrowserContext> {
  const context = await browser.newContext()
  const answer = await context.request.post("/api/v1/auth/login", {
    headers: fromOurPage(),
    data: { email: EMAIL, password: OWNER_PASSWORD },
  })
  expect(answer.status(), `Login as ${EMAIL}. Is the database seeded?`).toBe(200)
  return context
}

/** Invites `address` and gives the link out of the mail. */
export async function invite(
  owner: BrowserContext,
  address: string,
  role = "member",
): Promise<string> {
  const answer = await owner.request.post("/api/v1/settings/invites", {
    headers: fromOurPage(),
    data: { email: address, role },
  })
  expect(answer.status()).toBe(201)
  return linkFromMail(address, "invite")
}

/** Somebody new in the demo workspace, signed in, in a browser of their own. */
export async function newMember(
  browser: Browser,
  owner: BrowserContext,
  name: string,
  role = "member",
): Promise<{ address: string; context: BrowserContext; post: PostAs }> {
  const address = newAddress(name.toLowerCase())
  const token = new URL(await invite(owner, address, role)).hash.slice(1)
  const context = await browser.newContext()
  const post = postAs(context)
  await post("/api/v1/auth/invitations/accept", { token, name, password: PASSWORD })
  return { address, context, post }
}

type PostAs = (path: string, data: unknown) => Promise<void>

function postAs(context: BrowserContext): PostAs {
  return async (path, data) => {
    const answer = await context.request.post(path, { headers: fromOurPage(), data })
    expect(answer.status(), `POST ${path}`).toBeLessThan(300)
  }
}

export async function logIn(page: Page, address: string, password = PASSWORD): Promise<void> {
  await page.getByLabel("Email", { exact: true }).fill(address)
  await page.getByLabel("Password", { exact: true }).fill(password)
  await page.getByRole("button", { name: "Log in", exact: true }).click()
}

export async function openAccountMenu(page: Page) {
  await page.getByRole("button", { name: /^Account menu for / }).click()
  return page.getByRole("menu", { name: "Account" })
}

/**
 * Opens a live connection with the cookie of this browser. From a public page, because a page of
 * the app leaves as soon as its access ends, and would take the connection with it.
 */
export async function listen(browser: BrowserContext) {
  const page = await browser.newPage()
  await page.goto("/no-such-page")
  const connection = await page.evaluateHandle(async () => {
    const socket = new WebSocket("/api/v1/notifications/ws")
    const ended = new Promise<number>((resolve) => {
      socket.onclose = ({ code }) => resolve(code)
    })
    const opened = await new Promise<boolean>((resolve) => {
      socket.onopen = () => resolve(true)
      socket.onerror = () => resolve(false)
    })
    return { opened, ended }
  })
  return {
    opened: await connection.evaluate(({ opened }) => opened),
    /** The code it ends with. Waits for that, but not for the quarter of an hour it may last. */
    ending: () =>
      connection.evaluate(({ ended }) =>
        Promise.race([
          ended,
          new Promise<string>((resolve) => setTimeout(() => resolve("still open"), 3_000)),
        ]),
      ),
  }
}

export async function signOut(page: Page): Promise<void> {
  await (await openAccountMenu(page)).getByRole("menuitem", { name: "Sign out" }).click()
  await page.waitForURL("**/login")
}

/** What an authenticator app shows. A code counts once, so a second one is from the next step. */
export function appCode(key: string, stepsAhead = 0): string {
  return totpCode(key.replace(/\s/g, ""), totpStepAt(Date.now()) + stepsAhead)
}
