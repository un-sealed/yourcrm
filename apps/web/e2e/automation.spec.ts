import { expect, test, type APIRequestContext, type Page } from "@playwright/test"
import { PASSWORD, SIGNED_OUT } from "./auth-state"

/**
 * Automation primary workflow (spec 25 §19). Run with the web app and API
 * up: `bun run dev & bunx playwright test`.
 */

test("automation replaces the placeholder and offers the create path", async ({ page }) => {
  await page.goto("/app/automation")
  await expect(page.getByText("Coming soon")).toHaveCount(0)
  await expect(page.getByRole("heading", { name: "Automation" })).toBeVisible()
  await expect(page.getByRole("link", { name: "New automation" }).first()).toBeVisible()
})

test("the builder walks trigger -> conditions -> actions", async ({ page }) => {
  await page.goto("/app/automation/new")
  await expect(page.getByRole("heading", { name: "New automation" })).toBeVisible()
  await expect(page.getByRole("textbox", { name: /^Name/ })).toBeVisible()
  await expect(page.getByLabel("Trigger")).toBeVisible()
  await expect(page.getByRole("button", { name: "Add conditions" })).toBeVisible()
  await expect(page.getByRole("button", { name: "Add action" })).toBeVisible()

  // Saving is refused until the draft would pass server validation.
  await expect(page.getByRole("button", { name: "Save automation" })).toBeDisabled()
  await page.getByRole("textbox", { name: /^Name/ }).fill("Welcome new people")
  await expect(page.getByRole("button", { name: "Save automation" })).toBeDisabled()
})

/** Talks to the API as the signed-in owner, for what a test needs to exist. */
function apiOf(request: APIRequestContext, baseURL: string | undefined) {
  const headers = { origin: baseURL ?? "" }
  return {
    async create<T>(path: string, data: unknown): Promise<T> {
      const res = await request.post(`/api/v1${path}`, { data, headers })
      expect(res.status(), await res.text()).toBe(201)
      return ((await res.json()) as { data: T }).data
    },
    remove: (path: string) => request.delete(`/api/v1${path}`, { headers }),
  }
}

const problem = (page: Page, text: string) => page.getByRole("alert").filter({ hasText: text })

test("a trigger offers its own fields and only the actions that can work", async ({
  page,
  baseURL,
}) => {
  await page.goto("/app/automation/new")
  await page.getByRole("textbox", { name: /^Name/ }).fill("Urgent tickets")
  await page.getByLabel("Trigger").selectOption({ label: "Ticket created" })
  await expect(page.getByLabel("Action 1 type").locator("option")).toHaveText([
    "Create a task",
    "Send an in-app notification",
  ])

  await page.getByRole("button", { name: "Add conditions" }).click()
  await page.getByRole("button", { name: "Condition", exact: true }).click()
  await page.getByLabel("Field", { exact: true }).selectOption({ label: "Priority" })
  await page.getByLabel("Task title").fill("Look at")
  await page.getByLabel("Insert a value").selectOption({ label: "Subject" })
  await expect(page.getByLabel("Task title")).toHaveValue("Look at {{subject}}")

  // A condition without a value would never match, so it cannot be saved.
  const save = page.getByRole("button", { name: "Save automation" })
  await expect(problem(page, "no value yet")).toBeVisible()
  await expect(save).toBeDisabled()
  await page.getByLabel("Filter value for Priority").selectOption({ label: "Urgent" })
  await expect(problem(page, "no value yet")).toHaveCount(0)
  await save.click()

  await expect(page.getByRole("heading", { name: "Urgent tickets" }).first()).toBeVisible()
  await expect(page.getByLabel("Filter value for Priority")).toHaveValue("urgent")
  await page.getByLabel("Trigger").selectOption({ label: "Meeting booked" })
  await expect(problem(page, "does not come with priority")).toBeVisible()
  await apiOf(page.request, baseURL).remove(`/automation/${page.url().split("/").pop()}`)
})

test("the fields of a custom object can be used once the object is chosen", async ({
  page,
  baseURL,
}) => {
  const api = apiOf(page.request, baseURL)
  const slug = `engine-${Date.now().toString(36)}`
  await api.create("/custom-objects", { slug, name: "Engine", pluralName: "Engines" })
  await api.create(`/custom-objects/${slug}/fields`, {
    key: "power",
    label: "Power",
    fieldType: "number",
    required: false,
    displayOrder: 0,
  })

  await page.goto("/app/automation/new")
  await page.getByLabel("Trigger").selectOption({ label: "Custom record updated" })
  await page.getByRole("button", { name: "Add conditions" }).click()
  await expect(page.getByText("first add a condition that says which object")).toBeVisible()
  await page.getByRole("button", { name: "Condition", exact: true }).click()
  await page.getByLabel("Filter value for Object").selectOption(slug)
  await expect(page.getByText("first add a condition that says which object")).toHaveCount(0)
  await page.getByRole("button", { name: "Condition", exact: true }).click()
  await page.getByLabel("Field", { exact: true }).last().selectOption({ label: "Power (Engine)" })
  await expect(page.getByLabel("Filter value for Power (Engine)")).toHaveAttribute("type", "number")
  await api.remove(`/custom-objects/${slug}`)
})

test("an automation whose trigger is gone says so and can still be renamed", async ({
  page,
  baseURL,
}) => {
  const api = apiOf(page.request, baseURL)
  const { id } = await api.create<{ id: string }>("/automation", {
    name: "Old automation",
    triggerEvent: "person.created",
    actions: [{ type: "add_tag", tag: "vip" }],
  })
  // Nobody can save such a trigger any more, so the answers are changed here.
  await page.route(/\/api\/v1\/automation(\?|\/[0-9a-f-]{36}$)/, async (route) => {
    if (route.request().method() !== "GET") return route.continue()
    const res = await route.fetch()
    await route.fulfill({
      response: res,
      body: (await res.text()).replaceAll('"person.created"', '"person.merged"'),
    })
  })

  await page.goto("/app/automation")
  const row = page.getByRole("row").filter({ hasText: "Old automation" }).first()
  await expect(row).toContainText("When people merged")
  await expect(row.getByText("Not available")).toBeVisible()

  await page.goto(`/app/automation/${id}`)
  await expect(problem(page, '"People merged" is not available any more')).toBeVisible()
  await page.getByRole("textbox", { name: /^Name/ }).fill("Renamed automation")
  const [sent] = await Promise.all([
    page.waitForRequest((request) => request.method() === "PATCH"),
    page.getByRole("button", { name: "Save changes" }).click(),
  ])
  expect(sent.postDataJSON()).toEqual({ name: "Renamed automation", description: null })
  await expect(page.getByText("Saved.")).toBeVisible()
  await api.remove(`/automation/${id}`)
})

test("a colleague can rename somebody else's automation, not change what it does", async ({
  page,
  browser,
  baseURL,
}) => {
  const api = apiOf(page.request, baseURL)
  const { id } = await api.create<{ id: string }>("/automation", {
    name: "Runs as the owner",
    triggerEvent: "ticket.created",
    actions: [{ type: "create_task", title: "Look at it" }],
  })
  const context = await browser.newContext({ baseURL, storageState: SIGNED_OUT })
  const signedIn = await context.request.post("/api/v1/auth/login", {
    data: { email: "sales@unsealed.local", password: PASSWORD },
    headers: { origin: baseURL ?? "" },
  })
  expect(signedIn.status()).toBe(200)

  const colleague = await context.newPage()
  await colleague.goto(`/app/automation/${id}`)
  await colleague.getByLabel("Task title").fill("Send me {{description}}")
  await colleague.getByRole("button", { name: "Save changes" }).click()
  await expect(problem(colleague, "Only its owner or an admin can change")).toBeVisible()

  await colleague.reload()
  await expect(colleague.getByLabel("Task title")).toHaveValue("Look at it")
  await colleague.getByRole("textbox", { name: /^Name/ }).fill("Better name")
  await colleague.getByRole("button", { name: "Save changes" }).click()
  await expect(colleague.getByText("Saved.")).toBeVisible()
  await context.close()
  await api.remove(`/automation/${id}`)
})

test("run history renders its own page with an explanation", async ({ page }) => {
  await page.goto("/app/automation/runs")
  await expect(page.getByRole("heading", { name: "Automation runs" })).toBeVisible()
  await expect(page.getByLabel("Filter by run status")).toBeVisible()
})

test("why a run failed can be read, also on a phone", async ({ page, baseURL }) => {
  const reason =
    "Step 1 was interrupted. It may or may not have taken effect, so it was not repeated, and no later step ran."
  const api = apiOf(page.request, baseURL)
  const automation = await api.create<{ id: string }>("/automation", {
    name: "Call new people",
    triggerEvent: "person.created",
    actions: [{ type: "create_task", title: "Call" }],
  })
  const runs = Array.from({ length: 20 }, (_, index) => ({
    id: `00000000-0000-4000-8000-0000000000${index + 10}`,
    workflowId: automation.id,
    triggerEvent: "person.created",
    entityType: "person",
    entityId: automation.id,
    status: "failed",
    depth: 0,
    error: reason,
    startedAt: "2026-01-02T10:00:00.000Z",
    finishedAt: "2026-01-02T10:00:01.000Z",
  }))
  const step = { id: "step", stepIndex: 0, actionType: "create_task", status: "interrupted" }
  await page.route(/\/api\/v1\/automation\/([0-9a-f-]{36}\/)?runs/, (route) => {
    const run = runs.find(({ id }) => route.request().url().includes(id))
    return route.fulfill({
      json: run
        ? { data: { ...run, steps: [{ ...step, error: reason, result: null }] } }
        : { data: runs, pagination: { nextCursor: null, limit: 50 } },
    })
  })
  await page.setViewportSize({ width: 390, height: 844 })

  await page.goto("/app/automation/runs")
  await page.getByRole("button", { name: "Steps" }).first().click()
  await expect(page.getByText(reason).first()).toBeInViewport({ ratio: 1 })

  await page.goto(`/app/automation/${automation.id}`)
  const sentence = page.getByRole("cell", { name: reason }).first()
  await expect(sentence).toBeVisible()
  expect((await sentence.boundingBox())?.width).toBeLessThan(390)
  await api.remove(`/automation/${automation.id}`)
})

test('on a phone a text box next to "Insert a value" keeps its height', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto("/app/automation/new")
  const heightOf = async (label: string | RegExp) =>
    (await page.getByRole("textbox", { name: label }).boundingBox())?.height
  expect(await heightOf("Task title")).toBe(await heightOf(/^Name/))
})

test("automation is usable on a mobile viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto("/app/automation")
  await expect(page.getByRole("heading", { name: "Automation" })).toBeVisible()
  await expect(page.getByRole("link", { name: "New automation" }).first()).toBeVisible()
})
