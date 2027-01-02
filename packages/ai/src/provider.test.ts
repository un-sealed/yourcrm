import { describe, expect, test } from "bun:test"
import {
  AI_PROVIDER_ERROR_CODES,
  AI_PROVIDER_ERROR_MESSAGES,
  AiProviderError,
  emptyAiUsage,
  sumAiUsage,
  type AiCompleteOptions,
  type AiCompletion,
  type AiMessage,
  type AiProvider,
  type AiToolDefinition,
} from "./index"

/**
 * Conformance fixture: the smallest object that satisfies the port. It
 * exists to prove the contract is implementable with no dependencies and to
 * fail compilation the moment the port changes shape incompatibly.
 */
function makeConformingProvider(): AiProvider {
  const answer = (model: string | undefined, text: string): AiCompletion => ({
    text,
    toolCalls: [],
    finishReason: "stop",
    model: model ?? "conformance-model",
    providerId: "conformance",
    usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
    latencyMs: 0,
  })
  return {
    id: "conformance",
    defaultModel: "conformance-model",
    complete: async (messages: readonly AiMessage[], opts?: AiCompleteOptions) =>
      answer(opts?.model, `${String(messages.length)} messages`),
    completeWithTools: async (
      messages: readonly AiMessage[],
      tools: readonly AiToolDefinition[],
      opts?: AiCompleteOptions,
    ) => answer(opts?.model, `${String(messages.length)}/${String(tools.length)}`),
  }
}

describe("ai/provider-port", () => {
  test("a dependency-free object satisfies AiProvider", async () => {
    const provider = makeConformingProvider()
    const completion = await provider.complete([{ role: "user", content: "hi" }])
    expect(completion.text).toBe("1 messages")
    expect(completion.providerId).toBe("conformance")
    expect(completion.usage.totalTokens).toBe(2)
  })

  test("an assistant turn can carry the reasoning that came with it", () => {
    const turn: AiMessage = {
      role: "assistant",
      content: "",
      toolCalls: [{ id: "call_1", name: "crm_query", arguments: {} }],
      reasoningContent: "The user wants a count.",
    }
    expect(turn.reasoningContent).toBe("The user wants a count.")
  })

  test("completeWithTools takes tool definitions and honours the model override", async () => {
    const provider = makeConformingProvider()
    const completion = await provider.completeWithTools(
      [{ role: "user", content: "count" }],
      [{ name: "crm_query", description: "query", parameters: { type: "object" } }],
      { model: "other-model" },
    )
    expect(completion.text).toBe("1/1")
    expect(completion.model).toBe("other-model")
  })
})

describe("ai/usage", () => {
  test("empty usage is all zeros", () => {
    expect(emptyAiUsage()).toEqual({ promptTokens: 0, completionTokens: 0, totalTokens: 0 })
  })

  test("usage folds across the steps of one tool loop", () => {
    const total = sumAiUsage([
      { promptTokens: 10, completionTokens: 4, totalTokens: 14 },
      { promptTokens: 22, completionTokens: 7, totalTokens: 29 },
    ])
    expect(total).toEqual({ promptTokens: 32, completionTokens: 11, totalTokens: 43 })
  })

  test("summing nothing is zero, not NaN", () => {
    expect(sumAiUsage([])).toEqual(emptyAiUsage())
  })
})

describe("ai/errors", () => {
  test("carries a branchable code, status and retryability", () => {
    const err = new AiProviderError("AI_PROVIDER_RATE_LIMITED", {
      detail: "slow down",
      status: 429,
      retryable: true,
    })
    expect(err).toBeInstanceOf(Error)
    expect(err.code).toBe("AI_PROVIDER_RATE_LIMITED")
    expect(err.status).toBe(429)
    expect(err.retryable).toBe(true)
  })

  test("defaults to non-retryable with no status and no detail", () => {
    const err = new AiProviderError("AI_PROVIDER_INVALID_RESPONSE")
    expect(err.status).toBeNull()
    expect(err.retryable).toBe(false)
    expect(err.detail).toBeNull()
  })

  /** The owner's rule: only system admins may see which provider is used. */
  test("upstream text stays in the detail and never reaches the message", () => {
    const upstream = "deepseek-v4-flash: 无效的令牌 (request id: 2026abc)"
    for (const code of AI_PROVIDER_ERROR_CODES) {
      const err = new AiProviderError(code, { detail: upstream, status: 401 })
      expect(err.message).toBe(AI_PROVIDER_ERROR_MESSAGES[code])
      expect(String(err)).not.toContain("deepseek")
      expect(err.detail).toBe(upstream)
    }
  })

  test("the wording people see names Wax and nothing technical", () => {
    for (const message of Object.values(AI_PROVIDER_ERROR_MESSAGES)) {
      expect(message).toStartWith("Wax ")
      expect(message).not.toMatch(/provider|model|api|key|token|http|\d{3}|AI_/i)
    }
  })
})
