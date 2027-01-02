import { describe, expect, test } from "bun:test"
import { AiProviderError, type AiCompletion } from "@unsealed-crm/ai"
import { createFakeAiUsageStore } from "@unsealed-crm/testing"
import { createAiSpendGuard } from "./guard"
import { aiUsagePeriod, effectiveAiTokenLimit } from "./period"

const PERSON = { workspaceId: "ws_1", actorId: "user_1" }

function completion(totalTokens: number): AiCompletion {
  return {
    text: "ok",
    toolCalls: [],
    finishReason: "stop",
    model: "m",
    providerId: "p",
    usage: { promptTokens: totalTokens, completionTokens: 0, totalTokens },
    latencyMs: 1,
  }
}

describe("ai-usage/guard", () => {
  test("no limit anywhere: everything passes and is still counted", async () => {
    const store = createFakeAiUsageStore()
    const guard = createAiSpendGuard({ store, defaultMonthlyTokenLimit: 0 })
    await guard.admit(PERSON)
    await guard.spend(PERSON, async () => completion(1_000_000))
    await guard.spend(PERSON, async () => completion(1))
    expect(store.usedTokens).toBe(1_000_001)
  })

  test("the workspace's own allowance beats the default, in both directions", async () => {
    const spend = (overrideTokens: number | null, defaultMonthlyTokenLimit: number) =>
      createAiSpendGuard({
        store: createFakeAiUsageStore({ usedTokens: 100, overrideTokens }),
        defaultMonthlyTokenLimit,
      }).spend(PERSON, async () => completion(1))

    await expect(spend(null, 100)).rejects.toMatchObject({ code: "AI_BUDGET_EXCEEDED" })
    await expect(spend(100, 0)).rejects.toMatchObject({ code: "AI_BUDGET_EXCEEDED" })
    await expect(spend(101, 50)).resolves.toBeDefined()
    // 0 means "no limit" for one workspace, whatever the default says.
    await expect(spend(0, 50)).resolves.toBeDefined()
  })

  test("a used-up month does not call the provider, and names the day it restarts", async () => {
    let calls = 0
    const guard = createAiSpendGuard({
      store: createFakeAiUsageStore({ usedTokens: 10 }),
      defaultMonthlyTokenLimit: 10,
      now: () => new Date("2026-12-31T23:00:00Z"),
    })
    await expect(
      guard.spend(PERSON, async () => {
        calls += 1
        return completion(1)
      }),
    ).rejects.toThrow(
      "Your workspace has used all of its Wax allowance for this month. It starts again on 1 January.",
    )
    expect(calls).toBe(0)
  })

  test("a call given up on is charged its estimate; one that never ran is free", async () => {
    const store = createFakeAiUsageStore()
    const guard = createAiSpendGuard({ store, defaultMonthlyTokenLimit: 0 })
    const fail = (err: Error) =>
      guard.spend(PERSON, () => Promise.reject(err)).catch((reason: unknown) => reason)
    const usage = { promptTokens: 40, completionTokens: 0, totalTokens: 40 }
    const timeout = new AiProviderError("AI_PROVIDER_TIMEOUT", { usage })
    expect(await fail(timeout)).toBe(timeout)
    await fail(new AiProviderError("AI_PROVIDER_UNAVAILABLE"))
    expect(store.charges).toEqual([
      { ...PERSON, month: expect.stringMatching(/^\d{4}-\d{2}-01$/), tokens: 40 },
    ])
  })

  test("usage lands in the month the call ended in", async () => {
    const store = createFakeAiUsageStore()
    let now = new Date("2027-01-31T23:59:59Z")
    const guard = createAiSpendGuard({ store, defaultMonthlyTokenLimit: 0, now: () => now })
    await guard.spend(PERSON, async () => {
      now = new Date("2027-02-01T00:00:10Z")
      return completion(5)
    })
    expect(store.charges[0]?.month).toBe("2027-02-01")
  })

  test("one person is stopped after the window's requests and told how long", async () => {
    const store = createFakeAiUsageStore()
    const guard = createAiSpendGuard({
      store,
      defaultMonthlyTokenLimit: 0,
      requestsPerWindow: 2,
    })
    await guard.admit(PERSON)
    await guard.admit(PERSON)
    await expect(guard.admit(PERSON)).rejects.toMatchObject({
      code: "RATE_LIMITED",
      retryAfterSeconds: 90,
    })
  })
})

describe("ai-usage/period", () => {
  test("is the UTC calendar month, across a year end", () => {
    const period = aiUsagePeriod(new Date("2026-12-31T23:59:59.999Z"))
    expect(period.month).toBe("2026-12-01")
    expect(period.resetsAt.toISOString()).toBe("2027-01-01T00:00:00.000Z")
  })

  test("0 means no limit in both places", () => {
    expect(effectiveAiTokenLimit(null, 0)).toBeNull()
    expect(effectiveAiTokenLimit(0, 100)).toBeNull()
    expect(effectiveAiTokenLimit(null, 100)).toBe(100)
    expect(effectiveAiTokenLimit(7, 100)).toBe(7)
  })
})
