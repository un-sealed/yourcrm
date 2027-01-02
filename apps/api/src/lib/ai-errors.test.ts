import { describe, expect, test } from "bun:test"
import { AI_PROVIDER_ERROR_CODES, AiProviderError } from "@unsealed-crm/ai"
import { AiBudgetExceededError, AiRequestLimitError } from "@unsealed-crm/crm/src/ai-usage"
import { ConversationAnalysisFailedError } from "@unsealed-crm/crm/src/conversation-intelligence"
import { makeSession } from "@unsealed-crm/testing"
import { Hono } from "hono"
import type { AppEnv } from "../hono-env"
import { aiErrorResponse } from "./ai-errors"

/** What a caller receives when `err` comes out of an AI service. */
async function answer(err: unknown, systemRole: string | null = null) {
  const app = new Hono<AppEnv>()
  app.get("/", (c) => {
    const session = makeSession({ role: "owner" })
    c.set("session", { ...session, user: { ...session.user, systemRole } } as never)
    c.set("requestId", "req_1")
    return aiErrorResponse(c, err) ?? c.text("not ours", 418)
  })
  const res = await app.request("/")
  return { status: res.status, headers: res.headers, text: await res.text() }
}

const LEAK = "acme-llm-9 rejected the key (401): 无效的令牌"

describe("aiErrorResponse", () => {
  test("everybody gets a plain sentence; only a system admin gets the reason", async () => {
    const err = new AiProviderError("AI_PROVIDER_UNAUTHORIZED", { detail: LEAK })
    const owner = await answer(err)
    expect(owner.status).toBe(503)
    expect(JSON.parse(owner.text)).toEqual({
      error: {
        code: "AI_PROVIDER_UNAUTHORIZED",
        message: "Wax is unavailable right now. Please try again in a few minutes.",
        requestId: "req_1",
      },
    })
    const admin = JSON.parse((await answer(err, "system_admin")).text)
    expect(admin.error.message).toBe(
      "Wax is unavailable right now. Please try again in a few minutes.",
    )
    expect(admin.error.details).toEqual({ reason: LEAK })
  })

  test("every provider code has a status and never leaks its detail", async () => {
    const statuses: Record<string, number> = {}
    for (const code of AI_PROVIDER_ERROR_CODES) {
      const res = await answer(new AiProviderError(code, { detail: LEAK }))
      statuses[code] = res.status
      expect(res.text).not.toContain("acme-llm")
    }
    expect(statuses).toEqual({
      AI_PROVIDER_UNAVAILABLE: 502,
      AI_PROVIDER_TIMEOUT: 504,
      AI_PROVIDER_CANCELLED: 503,
      AI_PROVIDER_UNAUTHORIZED: 503,
      AI_PROVIDER_RATE_LIMITED: 502,
      AI_PROVIDER_INVALID_RESPONSE: 502,
      AI_PROVIDER_NOT_CONFIGURED: 503,
    })
  })

  test("a used-up month is 429 and says when it starts again", async () => {
    for (const err of [
      new AiBudgetExceededError(new Date(Date.UTC(2027, 1, 1))),
      new ConversationAnalysisFailedError("AI_BUDGET_EXCEEDED", "Your workspace has used …"),
    ]) {
      const res = await answer(err)
      expect(res.status).toBe(429)
      const { error } = JSON.parse(res.text)
      expect(error.code).toBe("AI_BUDGET_EXCEEDED")
      expect(error.details.resetsAt).toMatch(/-01T00:00:00\.000Z$/)
      // A client that retries on this header would wait for weeks.
      expect(res.headers.get("retry-after")).toBeNull()
    }
  })

  test("one person asking too fast is 429 with a Retry-After", async () => {
    const res = await answer(new AiRequestLimitError(90))
    expect(res.status).toBe(429)
    expect(res.headers.get("retry-after")).toBe("90")
    expect(JSON.parse(res.text).error).toMatchObject({
      code: "RATE_LIMITED",
      message: "That is a lot of requests to Wax in a short time. Please try again in 2 minutes.",
    })
  })

  test("a failed analysis is answered with its code; anything else is not ours", async () => {
    const failed = new ConversationAnalysisFailedError("AI_PROVIDER_TIMEOUT", "Too long.", LEAK)
    expect((await answer(failed)).status).toBe(504)
    expect((await answer(failed)).text).not.toContain("acme-llm")
    // The same code on a foreign error proves nothing about its message.
    const foreign = Object.assign(new Error(LEAK), { code: "AI_PROVIDER_TIMEOUT" })
    expect((await answer(foreign)).status).toBe(418)
  })
})
