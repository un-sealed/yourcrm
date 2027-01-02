import { expect, test, type Page } from "@playwright/test"
import { stubWax } from "./wax-state"

/**
 * What the AI pages say when Wax is missing, fails or runs out, and whether
 * a proposal and an agent can be read on a phone. The answers of the API are
 * stubbed, because these states are hard to produce on purpose.
 */

const PHONE = { width: 390, height: 844 }
const AGENT_ID = "0b6c1c5e-6f0e-4b52-9f0e-000000000001"
const LONG_NOTE =
  "Call back after the trade fair. https://example.com/a/very/long/address/without/any/space/that/has/to/wrap/somewhere END-OF-NOTE"

async function stubAgents(page: Page) {
  const agent = {
    id: AGENT_ID,
    workspaceId: "ws",
    name: "Weekly pipeline hygiene for the northern region",
    description: null,
    instructions: "Find people without a job title.",
    model: null,
    tools: ["crm_query", "crm_propose_change"],
    triggerType: "manual",
    triggerEvent: null,
    triggerEntityType: null,
    ownerId: "user",
    status: "disabled",
    maxSteps: 5,
    maxToolCalls: 10,
    maxTotalTokens: 20000,
    lastRunAt: null,
    createdAt: "2027-01-02T10:00:00.000Z",
    updatedAt: "2027-01-02T10:00:00.000Z",
  }
  await page.route("**/api/v1/ai/agents?*", (route) =>
    route.fulfill({ json: { data: [agent], pagination: { nextCursor: null, limit: 50 } } }),
  )
  await page.route("**/api/v1/ai/agents/*/runs?*", (route) =>
    route.fulfill({ json: { data: [], pagination: { nextCursor: null, limit: 20 } } }),
  )
}

test.describe("without an AI provider", () => {
  test("the chat says so and offers no box to write in", async ({ page }) => {
    await stubWax(page, false)
    await page.goto("/app/ai")
    await expect(page.getByText("Wax is not set up yet")).toBeVisible()
    await expect(page.getByLabel("Your question")).toHaveCount(0)
    await expect(page.getByRole("button", { name: "New chat" })).toHaveCount(0)
    // Nothing else on the page promises an answer either.
    await expect(page.getByRole("link", { name: "Open Wax" })).toBeHidden()
  })

  test("a system admin is led to where a provider is connected", async ({ page }) => {
    await stubWax(page, false)
    const user = { id: "u", name: "Ada", email: "ada@example.com", systemRole: "system_admin" }
    await page.route("**/api/v1/auth/me", (route) =>
      route.fulfill({
        json: {
          data: {
            user,
            workspaceId: "ws",
            memberships: [{ workspaceId: "ws", role: "owner" }],
          },
        },
      }),
    )
    await page.goto("/app/ai")
    await expect(page.getByRole("link", { name: "Set up Wax" })).toHaveAttribute(
      "href",
      "/admin/ai",
    )
  })

  test("call insights and agents stay readable, without buttons that cannot work", async ({
    page,
  }) => {
    await stubWax(page, false)
    await stubAgents(page)
    await page.goto("/app/conversation-intelligence")
    await expect(page.getByTestId("wax-notice")).toContainText("Wax is not set up yet")
    await expect(page.getByLabel("Filter by status")).toBeVisible()
    await expect(page.getByRole("button", { name: "Analyse a conversation" })).toHaveCount(0)

    await page.goto("/app/ai/agents")
    await expect(page.getByTestId("wax-notice")).toContainText("Agents cannot run")
    await expect(page.getByRole("button", { name: "Turn on" })).toBeVisible()
    await expect(page.getByRole("button", { name: "Run", exact: true })).toHaveCount(0)
  })
})

test("a failure shows a sentence, and the real reason only when the API sent it", async ({
  page,
}) => {
  await stubWax(page, true)
  const extra: { details?: { reason: string } } = {}
  await page.route("**/api/v1/ai/chat", (route) =>
    route.fulfill({
      status: 503,
      json: {
        error: {
          code: "AI_PROVIDER_UNAUTHORIZED",
          message: "Wax is unavailable right now. Please try again in a few minutes.",
          ...extra,
        },
      },
    }),
  )
  await page.goto("/app/ai")
  const question = page.getByLabel("Your question")
  await question.fill("How many deals are open?")
  await page.getByRole("button", { name: "Send" }).click()
  const alert = page.getByRole("alert").filter({ hasText: "Wax is unavailable" })
  await expect(alert).toBeVisible()
  await expect(alert).not.toContainText("system admins")
  await expect(alert).not.toContainText("AI_PROVIDER")
  // The question is not lost.
  await expect(question).toHaveValue("How many deals are open?")

  extra.details = { reason: "The endpoint refused the key." }
  await page.getByRole("button", { name: "Send" }).click()
  await expect(alert).toContainText("Shown to system admins only: The endpoint refused the key.")
})

test("owners and admins see what is left of the allowance", async ({ page }) => {
  await stubWax(page, true)
  await page.route("**/api/v1/ai/usage", (route) =>
    route.fulfill({
      json: {
        data: {
          usedTokens: 12_400,
          limitTokens: 100_000,
          remainingTokens: 87_600,
          exhausted: false,
          periodStart: "2027-01-01T00:00:00.000Z",
          resetsAt: "2027-02-01T00:00:00.000Z",
        },
      },
    }),
  )
  await page.goto("/app/ai")
  const allowance = page.getByTestId("wax-allowance")
  await expect(allowance).toContainText("12% used this month")
  await expect(allowance).toContainText("It starts again on 1 February.")
})

test("an analysis that failed or still runs is explained in words", async ({ page }) => {
  await stubWax(page, true)
  const base = {
    workspaceId: "ws",
    subjectType: "call",
    subjectId: "call-1",
    analysisType: "action_items",
    providerId: null,
    model: null,
    runId: null,
    output: null,
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    latencyMs: 0,
    sourceChars: 100,
    analysedChars: 100,
    truncated: false,
    createdAt: "2027-01-02T10:00:00.000Z",
    updatedAt: "2027-01-02T10:00:00.000Z",
  }
  const failed = {
    ...base,
    id: "failed-1",
    status: "failed",
    errorCode: "AI_PROVIDER_TIMEOUT",
    errorMessage: "Wax took too long to answer. Please try again.",
  }
  const running = {
    ...base,
    id: "running-1",
    status: "running",
    errorCode: null,
    errorMessage: null,
  }
  const asked: (string | null)[] = []
  await page.route("**/api/v1/conversation-intelligence/analyses?*", (route) => {
    const status = new URL(route.request().url()).searchParams.get("status")
    asked.push(status)
    const rows = [failed, running].filter((row) => status === null || row.status === status)
    return route.fulfill({ json: { data: rows, pagination: { nextCursor: null, limit: 25 } } })
  })
  await page.route("**/api/v1/conversation-intelligence/analyses/*", (route) =>
    route.fulfill({
      json: {
        data: {
          analysis: route.request().url().includes("failed") ? failed : running,
          subject: null,
        },
      },
    }),
  )

  await page.goto("/app/conversation-intelligence")
  const detail = page.getByRole("article")
  await expect(detail).toContainText("Wax took too long to answer. Please try again.")
  await expect(page.getByText("AI_PROVIDER_TIMEOUT")).toHaveCount(0)
  // A failed search for promises is not the same as "nobody promised anything".
  await expect(page.getByText("No commitments found")).toHaveCount(0)

  await page.getByLabel("Filter by status").selectOption({ label: "Running" })
  await expect(detail).toContainText("Wax is reading the conversation now.")
  await expect(detail.getByRole("button", { name: "Check again" })).toBeVisible()
  expect(asked).toContain("running")
})

test("on a phone the whole proposed value can be read before approving", async ({ page }) => {
  await page.setViewportSize(PHONE)
  await stubAgents(page)
  await page.route("**/api/v1/ai/governance/requests?*", (route) =>
    route.fulfill({
      json: {
        data: [
          {
            id: "request-1",
            workspaceId: "ws",
            actorType: "agent",
            actorId: "user",
            agentId: AGENT_ID,
            model: null,
            runId: "run-1",
            correlationId: null,
            objectType: "person",
            recordId: "person-1",
            action: "update",
            before: { jobTitle: "CEO", notes: null },
            after: { jobTitle: "Chief Technology Officer", notes: LONG_NOTE },
            rationale: "The signature says so.",
            status: "pending",
            policyMode: "require_approval",
            requestedRole: "member",
            expiresAt: null,
            decidedAt: null,
            appliedAt: null,
            applyError: null,
            revertedAt: null,
            createdAt: "2027-01-02T10:00:00.000Z",
            updatedAt: "2027-01-02T10:00:00.000Z",
          },
        ],
        pagination: { nextCursor: null, limit: 25 },
      },
    }),
  )
  await page.goto("/app/ai/governance")
  const card = page.getByRole("article")
  await expect(card).toContainText("Weekly pipeline hygiene for the northern region")
  await expect(card).toContainText("Needs approval")
  await expect(card).not.toContainText("require_approval")
  await expect(card.getByRole("link", { name: "Open the person" })).toHaveAttribute(
    "href",
    "/app/people/person-1",
  )
  for (const value of ["Chief Technology Officer", LONG_NOTE]) {
    const box = await card.getByText(value, { exact: true }).boundingBox()
    if (box === null) throw new Error(`"${value.slice(0, 20)}" is not on the page`)
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(PHONE.width)
  }
  // Laid out as blocks it is still a table for screen readers.
  await expect(card.getByRole("table")).toBeVisible()
  await expect(card.getByRole("rowheader", { name: "Job title" })).toBeVisible()
})

test("an agent is shown even when the person's role is known only later", async ({ page }) => {
  await stubWax(page, true)
  await stubAgents(page)
  // The list arrives first, then who is looking at it.
  await page.route("**/api/v1/auth/me", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    await route.continue()
  })
  await page.goto("/app/ai/agents")
  await expect(page.getByRole("heading", { level: 2 }).first()).toBeVisible()
  await expect(page.getByRole("button", { name: "Run", exact: true })).toBeVisible()
  await expect(page.getByText("Something went wrong")).toHaveCount(0)
})

test("on a phone the buttons of an agent leave its name alone", async ({ page }) => {
  await page.setViewportSize(PHONE)
  await stubWax(page, true)
  await stubAgents(page)
  await page.goto("/app/ai/agents")
  const name = page.getByRole("heading", {
    name: "Weekly pipeline hygiene for the northern region",
  })
  const nameBox = await name.boundingBox()
  const buttonBox = await page.getByRole("button", { name: "Turn on" }).boundingBox()
  if (nameBox === null || buttonBox === null) throw new Error("the agent is not on the page")
  expect(nameBox.width).toBeGreaterThan(200)
  expect(nameBox.x + nameBox.width).toBeLessThanOrEqual(PHONE.width)
  // The list above it is cut with dots at the card's edge, not by the screen.
  const rowBox = await page.getByRole("list", { name: "AI agents" }).boundingBox()
  expect((rowBox?.x ?? 0) + (rowBox?.width ?? 999)).toBeLessThanOrEqual(PHONE.width)
  expect(nameBox.y + nameBox.height).toBeLessThanOrEqual(buttonBox.y)
  await expect(page.getByText("Propose a change")).toBeVisible()
  await expect(page.getByText("crm_propose_change")).toHaveCount(0)
})
