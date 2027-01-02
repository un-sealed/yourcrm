import { readFile } from "node:fs/promises"
import { expect, test, type Locator, type Page } from "@playwright/test"

import { SIGNED_OUT } from "./auth-state"
import { stubChannels } from "./channel-states"

/**
 * Files, from the browser to the storage and back. Needs the API with a real
 * bucket behind it: the page sends files straight to the storage, so this is
 * where the links, the bucket's CORS rule and the content policy meet.
 */

const MB = 1024 * 1024
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
)
const PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n" +
    "2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
    "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\n" +
    "trailer<</Root 1 0 R>>\n%%EOF\n",
)

type Picked = { name: string; mimeType: string; buffer: Buffer }
const text = (name: string, content = name): Picked => ({
  name,
  mimeType: "text/plain",
  buffer: Buffer.from(content),
})

/** Links into the storage, whatever address it has. */
const toStorage = (url: URL) => url.searchParams.has("X-Amz-Signature")

async function create(page: Page, path: string, data: object): Promise<string> {
  const answer = await page.request.post(`/api/v1/${path}`, { data })
  expect(answer.status(), await answer.text()).toBe(201)
  return ((await answer.json()) as { data: { id: string } }).data.id
}

async function openPerson(page: Page): Promise<{ id: string; card: Locator }> {
  const id = await create(page, "people", { firstName: "Files", lastName: crypto.randomUUID() })
  await page.goto(`/app/people/${id}`)
  return { id, card: page.getByTestId("record-files") }
}

async function choose(page: Page, place: Locator, files: Picked[]): Promise<void> {
  const chooser = page.waitForEvent("filechooser")
  await place.getByRole("button", { name: /^(Choose|Attach) files$/ }).click()
  await (await chooser).setFiles(files)
}

const row = (place: Locator, name: string) =>
  place.getByRole("list", { name: "Files" }).getByRole("link", { name, exact: true })

async function namesOn(page: Page, personId: string): Promise<string[]> {
  const answer = await page.request.get(
    `/api/v1/files?subjectType=person&subjectId=${personId}&limit=50`,
  )
  const { data } = (await answer.json()) as { data: { fileName: string }[] }
  return data.map((file) => file.fileName).sort()
}

/** Slow enough to see something move. Chromium only, like this suite. */
async function slowUploads(page: Page, bytesPerSecond: number): Promise<void> {
  const session = await page.context().newCDPSession(page)
  await session.send("Network.emulateNetworkConditions", {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: bytesPerSecond,
  })
}

const refusedByPolicy: string[] = []
test.beforeEach(({ page }) => {
  refusedByPolicy.length = 0
  page.on("console", (message) => {
    if (message.text().includes("Content Security Policy")) refusedByPolicy.push(message.text())
  })
})
test.afterEach(() => expect(refusedByPolicy).toEqual([]))

test("files can be added to people, companies, deals and tickets", async ({ page }) => {
  const personId = await create(page, "people", { firstName: "Files", lastName: "Requester" })
  const records = [
    ["people", personId],
    ["companies", await create(page, "companies", { name: "Files GmbH" })],
    ["deals", await create(page, "deals", { name: "Files deal" })],
    ["tickets", await create(page, "tickets", { subject: "Files", requesterId: personId })],
  ]
  for (const [path, id] of records) {
    await page.goto(`/app/${path}/${id}`)
    const card = page.getByTestId("record-files")
    await expect(card.getByText("No files yet.")).toBeVisible()
    await choose(page, card, [text(`for ${path}.txt`)])
    await expect(row(card, `for ${path}.txt`)).toBeVisible()
    await page.reload()
    await expect(row(card, `for ${path}.txt`)).toBeVisible()
  }
})

test("several files at once: each shows how far it is, and one can be canceled", async ({
  page,
}) => {
  const { id, card } = await openPerson(page)
  await slowUploads(page, 1.5 * MB)
  const film = {
    name: "film.bin",
    mimeType: "application/octet-stream",
    buffer: Buffer.alloc(8 * MB),
  }
  await choose(page, card, [film, text("note.txt"), text("list.txt")])

  const bar = card.getByRole("progressbar", { name: "Uploading film.bin" })
  const percent = async () => Number(await bar.getAttribute("aria-valuenow"))
  await expect.poll(percent).toBeGreaterThan(0)
  const early = await percent()
  await expect.poll(percent).toBeGreaterThan(early)
  expect(await percent()).toBeLessThan(100)

  await card.getByRole("button", { name: "Cancel film.bin" }).click()
  await expect(bar).toHaveCount(0)
  await expect(row(card, "note.txt")).toBeVisible()
  await expect(row(card, "list.txt")).toBeVisible()
  expect(await namesOn(page, id)).toEqual(["list.txt", "note.txt"])
})

test("files can be dropped, and the button works with the keyboard", async ({ page }) => {
  const { card } = await openPerson(page)
  const dropped = await page.evaluateHandle(() => {
    const transfer = new DataTransfer()
    transfer.items.add(new File(["hello"], "dropped.txt", { type: "text/plain" }))
    return transfer
  })
  await card.getByTestId("upload-area").dispatchEvent("drop", { dataTransfer: dropped })
  await expect(row(card, "dropped.txt")).toBeVisible()

  const chooser = page.waitForEvent("filechooser")
  await card.getByRole("button", { name: "Choose files" }).focus()
  await page.keyboard.press("Enter")
  await (await chooser).setFiles([text("typed.txt")])
  await expect(row(card, "typed.txt")).toBeVisible()
})

test("a file over the limit is refused before anything is sent", async ({ page }) => {
  const { id, card } = await openPerson(page)
  const sent: string[] = []
  page.on("request", (request) => {
    if (toStorage(new URL(request.url()))) sent.push(request.method())
  })
  const large = {
    name: "large.zip",
    mimeType: "application/zip",
    buffer: Buffer.alloc(25 * MB + 1),
  }
  await choose(page, card, [large])
  await expect(card.getByRole("alert")).toHaveText(
    "This file is too large (25.1 MB). A file can have up to 25 MB.",
  )
  // The same file will never fit.
  await expect(card.getByRole("button", { name: "Try large.zip again" })).toHaveCount(0)
  await card.getByRole("button", { name: "Remove large.zip" }).click()
  await expect(card.getByRole("alert")).toHaveCount(0)
  expect(sent).toEqual([])
  expect(await namesOn(page, id)).toEqual([])
})

test("storage that cannot be reached, and a file that never arrived, can be tried again", async ({
  page,
}) => {
  const { card } = await openPerson(page)
  await page.route(toStorage, (route) => route.abort())
  await choose(page, card, [text("stubborn.txt")])
  await expect(card.getByRole("alert")).toHaveText(
    "Could not reach the file storage. Check your connection and try again.",
  )

  // The storage says yes and has nothing.
  await page.unroute(toStorage)
  await page.route(toStorage, (route) =>
    route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" } }),
  )
  await card.getByRole("button", { name: "Try stubborn.txt again" }).click()
  await expect(card.getByRole("alert")).toHaveText("The file did not arrive. Please try again.")
  await expect(row(card, "stubborn.txt")).toHaveCount(0)

  await page.unroute(toStorage)
  await card.getByRole("button", { name: "Try stubborn.txt again" }).click()
  await expect(row(card, "stubborn.txt")).toBeVisible()
  await expect(card.getByRole("alert")).toHaveCount(0)
})

test("offline is said in plain words, and it goes on afterwards", async ({ page, context }) => {
  const { card } = await openPerson(page)
  await expect(card.getByText("No files yet.")).toBeVisible()
  await context.setOffline(true)
  await choose(page, card, [text("train.txt")])
  await expect(card.getByRole("alert")).toHaveText("You are offline. Reconnect and try again.")
  await context.setOffline(false)
  await card.getByRole("button", { name: "Try train.txt again" }).click()
  await expect(row(card, "train.txt")).toBeVisible()
})

test("an upload link that ran out is replaced without anybody noticing", async ({ page }) => {
  const { card } = await openPerson(page)
  await page.route("**/api/v1/files/uploads", async (route) => {
    const response = await route.fetch()
    const json = (await response.json()) as { data: { upload: { url: string } } }
    const url = new URL(json.data.upload.url)
    const anHourAgo = new Date(Date.now() - 3_600_000).toISOString()
    url.searchParams.set("X-Amz-Date", anHourAgo.replace(/[-:]|\.\d+/g, ""))
    json.data.upload.url = url.toString()
    await route.fulfill({ response, json })
  })
  const answers: number[] = []
  page.on("response", (response) => {
    if (response.request().method() === "PUT") answers.push(response.status())
  })
  await choose(page, card, [text("patient.txt")])
  await expect(row(card, "patient.txt")).toBeVisible()
  expect(answers).toEqual([403, 200])
})

test("a picture with an odd name can be looked at, saved, deleted and restored", async ({
  page,
}) => {
  const { card } = await openPerson(page)
  await choose(page, card, [
    { name: 'Angebot "Zoë"\nfür 報告.png', mimeType: "image/png", buffer: PNG },
  ])
  // The line break is gone, it could make a name look like another.
  const name = 'Angebot "Zoë" für 報告.png'
  await expect(row(card, name)).toBeVisible()

  await card.getByRole("button", { name: `Preview ${name}` }).click()
  const picture = page.getByRole("dialog").getByRole("img", { name })
  await expect
    .poll(() => picture.evaluate((image) => (image as HTMLImageElement).naturalWidth))
    .toBe(1)
  await page.keyboard.press("Escape")
  await expect(page.getByRole("dialog")).toHaveCount(0)

  const download = page.waitForEvent("download")
  await card.getByRole("button", { name: `Download ${name}` }).click()
  const saved = await download
  // Chromium writes quotes as `_`, files on Windows cannot have them.
  expect(saved.suggestedFilename().replaceAll("_", '"')).toBe(name)
  expect(await readFile(await saved.path())).toEqual(PNG)
  await expect(page).toHaveURL(/\/app\/people\//)

  await card.getByRole("button", { name: `Delete ${name}` }).click()
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click()
  await expect(row(card, name)).toHaveCount(0)

  await page.goto("/app/files/trash")
  const deleted = page.getByRole("row").filter({ hasText: name }).first()
  await deleted.getByRole("button", { name: `Restore ${name}` }).click()
  await page.goBack()
  await expect(row(card, name)).toBeVisible()
})

test("saving a file does not ask whether to leave a half-written reply", async ({ page }) => {
  const { card } = await openPerson(page)
  await choose(page, card, [text("agreed.txt")])
  await expect(row(card, "agreed.txt")).toBeVisible()
  // What a form with something unsaved does (`useUnsavedGuard`).
  await page.evaluate(() =>
    window.addEventListener("beforeunload", (event) => event.preventDefault()),
  )
  const asked: string[] = []
  page.on("dialog", (dialog) => {
    asked.push(dialog.type())
    void dialog.accept()
  })
  const download = page.waitForEvent("download")
  await card.getByRole("button", { name: "Download agreed.txt" }).click()
  expect((await download).suggestedFilename()).toBe("agreed.txt")
  expect(asked).toEqual([])
})

test("the Files page: add, find, delete for good", async ({ page }) => {
  // Longer than any column: the buttons of its row have to stay on the screen.
  const name = `contract ${crypto.randomUUID()} with all remarks of the legal department, final.txt`
  await page.goto("/app/files")
  await choose(page, page.getByRole("region", { name: "Add files" }), [text(name)])
  await expect(page.getByRole("link", { name })).toBeVisible()
  await expect(page.getByRole("meter", { name: "Space used" })).toBeVisible()

  await page.getByRole("searchbox", { name: "Search files" }).fill(name)
  await expect(page.getByRole("checkbox", { name: /^Select / })).toHaveCount(1)
  await page.getByRole("checkbox", { name: `Select ${name}` }).check()
  await page.getByRole("button", { name: "Delete", exact: true }).click()
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click()
  await expect(page.getByText("No files match")).toBeVisible()

  await page.goto("/app/files")
  await page.getByRole("link", { name: "Trash" }).click()
  const removeForGood = page.getByRole("button", { name: `Delete ${name} for good` })
  await expect(removeForGood).toBeInViewport({ ratio: 1 })
  await removeForGood.click()
  await page.getByRole("dialog").getByRole("button", { name: "Delete for good" }).click()
  await expect(page.getByText("1 file deleted for good")).toBeVisible()
  await expect(page.getByRole("row").filter({ hasText: name })).toHaveCount(0)
})

test("deleting everything on a later page leads back to the first one", async ({ page }) => {
  const file = (id: string, fileName: string) => ({
    id,
    fileName,
    mimeType: "text/plain",
    sizeBytes: 1,
    preview: null,
    attachedTo: null,
    createdAt: new Date().toISOString(),
  })
  let later = [file("later", "later.txt")]
  await page.route(/\/api\/v1\/files\?/, (route) => {
    const onLaterPage = new URL(route.request().url()).searchParams.has("cursor")
    const data = onLaterPage ? later : [file("first", "first.txt")]
    const nextCursor = onLaterPage ? null : "first"
    return route.fulfill({ json: { data, pagination: { nextCursor, limit: 25 } } })
  })
  await page.route("**/api/v1/files/later", (route) => {
    later = []
    return route.fulfill({ json: { data: { deleted: true } } })
  })
  await page.goto("/app/files")
  await page.getByRole("button", { name: "Next" }).click()
  await page.getByRole("checkbox", { name: "Select later.txt" }).check()
  await page.getByRole("button", { name: "Delete", exact: true }).click()
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click()
  await expect(page.getByRole("link", { name: "first.txt" })).toBeVisible()
})

test("a PDF is shown on its page, straight from the storage", async ({ page }) => {
  // The test browser has no PDF viewer. What counts is that the policy lets the frame load.
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "pdfViewerEnabled", { get: () => true }),
  )
  const { card } = await openPerson(page)
  await choose(page, card, [{ name: "offer.pdf", mimeType: "application/pdf", buffer: PDF }])
  await expect(row(card, "offer.pdf")).toBeVisible()
  const loaded = page.waitForResponse((response) => toStorage(new URL(response.url())))
  await row(card, "offer.pdf").click()
  await expect(page.getByRole("heading", { name: "Preview" })).toBeVisible()
  await expect(page.locator("iframe[title='offer.pdf']")).toBeVisible()
  const answer = await loaded
  expect(answer.status()).toBe(200)
  expect(answer.headers()["content-disposition"]).toMatch(/^inline/)
})

test("an email carries the files that were attached", async ({ page }) => {
  // A seeded workspace has no mailbox, and without one the page offers nothing to write.
  await stubChannels(page)
  const run = crypto.randomUUID()
  await page.goto("/app/email/new")
  const form = page.getByRole("form", { name: "Compose email" })
  await form.getByLabel(/^To/).fill("ada@example.org")
  await form.getByRole("textbox", { name: /^Message/ }).fill("See the file.")
  let body: { attachments?: { fileId: string }[] } = {}
  await page.route("**/api/v1/email/messages", async (route) => {
    body = route.request().postDataJSON() as typeof body
    // What is on its way cannot be taken back any more.
    await expect(attached.getByRole("button")).toBeDisabled()
    await route.fulfill({ status: 422, json: { error: { code: "TEST", message: "Only a test." } } })
  })

  const [confirmed] = await Promise.all([
    page.waitForResponse((response) => response.url().endsWith("/confirm")),
    choose(page, form, [text(`offer ${run}.txt`), text(`terms ${run}.txt`)]),
  ])
  expect(confirmed.status()).toBe(200)
  const attached = form.getByRole("list", { name: "Attached files" }).getByRole("listitem")
  await expect(attached).toHaveCount(2)
  // Nobody else gets to see what somebody is only thinking of sending, not even an admin.
  const listed = async () => {
    const answer = await page.request.get(`/api/v1/files?query=${run}`)
    return ((await answer.json()) as { data: unknown[] }).data.length
  }
  expect(await listed()).toBe(0)
  const [takenBack] = await Promise.all([
    page.waitForResponse((response) => response.request().method() === "DELETE"),
    attached.filter({ hasText: "terms" }).getByRole("button").click(),
  ])
  expect([takenBack.status(), takenBack.url()]).toEqual([
    200,
    expect.stringContaining("/api/v1/files/uploads/"),
  ])
  await expect(attached).toHaveCount(1)
  await form.getByRole("button", { name: "Send" }).click()
  await expect(page.getByText("Only a test.")).toBeVisible()
  expect(body.attachments).toEqual([{ fileId: expect.stringMatching(/^[0-9a-f-]{36}$/) }])
})

test("an email that is given up takes its files with it, also those still on their way", async ({
  page,
}) => {
  // A seeded workspace has no mailbox, and without one the page offers nothing to write.
  await stubChannels(page)
  await page.goto("/app/email/new")
  const form = page.getByRole("form", { name: "Compose email" })
  await slowUploads(page, MB)
  const film = {
    name: "film.bin",
    mimeType: "application/octet-stream",
    buffer: Buffer.alloc(8 * MB),
  }
  await choose(page, form, [text("note.txt"), film])
  await expect(form.getByRole("button", { name: "Remove note.txt" })).toBeVisible()
  await expect(form.getByRole("progressbar", { name: "Uploading film.bin" })).toBeVisible()
  const removed: number[] = []
  page.on("response", (response) => {
    const { pathname } = new URL(response.url())
    if (response.request().method() !== "DELETE") return
    if (pathname.startsWith("/api/v1/files/uploads/")) removed.push(response.status())
  })
  await form.getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(page).toHaveURL(/\/app\/email$/)
  await expect.poll(() => removed).toEqual([200, 200])
})

test("another company cannot open, change or delete it", async ({ page, browser }) => {
  const { id: personId, card } = await openPerson(page)
  await choose(page, card, [text("secret.txt")])
  await expect(row(card, "secret.txt")).toBeVisible()
  const href = await row(card, "secret.txt").getAttribute("href")
  const api = `/api/v1/files/${href?.split("/").pop()}`

  const stranger = await browser.newContext({ storageState: SIGNED_OUT })
  const { request } = stranger
  const email = `files-${crypto.randomUUID()}@example.test`
  const signup = await request.post("/api/v1/auth/signup", {
    data: { name: "Stranger", email, password: "Password123!", workspaceName: "Elsewhere" },
  })
  expect(signup.ok(), await signup.text()).toBe(true)
  const answers = [
    await request.get(api),
    await request.get(`${api}/download-url`),
    await request.get(`${api}/preview-url`),
    await request.patch(api, { data: { fileName: "mine.txt" } }),
    await request.delete(api),
    await request.post("/api/v1/files/uploads", {
      data: { fileName: "x.txt", sizeBytes: 1, subjectType: "person", subjectId: personId },
    }),
  ]
  expect(answers.map((answer) => answer.status())).toEqual([404, 404, 404, 404, 404, 404])

  const theirs = await stranger.newPage()
  await theirs.goto(href ?? "")
  await expect(
    theirs.getByText("This file does not exist, or you do not have access to it."),
  ).toBeVisible()
  await stranger.close()
  await page.reload()
  await expect(row(card, "secret.txt")).toBeVisible()
})

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test("files can be added and saved, and nothing sticks out", async ({ page }) => {
    const { card } = await openPerson(page)
    await expect(card.getByText("Or drop them here.")).toBeHidden()
    const name = `${"a very long name ".repeat(8)}.txt`
    await choose(page, card, [text(name)])
    const button = card.getByRole("button", { name: /^Download / })
    await expect(button).toBeInViewport({ ratio: 1 })
    const download = page.waitForEvent("download")
    await button.tap()
    expect((await download).suggestedFilename()).toContain("a very long name")
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(wide).toBeLessThanOrEqual(0)

    // The list of all files cuts the name as well, instead of hiding half of every card.
    await page.goto("/app/files")
    await expect(page.getByRole("checkbox", { name: `Select ${name}` }).first()).toBeInViewport({
      ratio: 1,
    })
  })

  test("the reason why an upload stopped has room next to the picture", async ({ page }) => {
    const { card } = await openPerson(page)
    await page.route(toStorage, (route) => route.abort())
    await choose(page, card, [text("tunnel.txt")])
    const reason = card.getByRole("alert")
    await expect(reason).toBeVisible()
    await expect(card.getByRole("button", { name: "Try tunnel.txt again" })).toBeInViewport()
    // Four lines at most, not one word per line.
    expect((await reason.boundingBox())?.height).toBeLessThan(80)
  })
})
