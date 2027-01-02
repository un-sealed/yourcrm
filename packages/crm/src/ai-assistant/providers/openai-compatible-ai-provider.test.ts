import { afterEach, describe, expect, test } from "bun:test"
import { AI_PROVIDER_ERROR_MESSAGES, AiProviderError } from "@unsealed-crm/ai"
import {
  FAKE_AI_API_KEY,
  FAKE_AI_LEAKY_MESSAGE,
  FAKE_AI_MODEL,
  startFakeAiProvider,
  type FakeAiProvider,
  type FakeAiProviderOptions,
} from "@unsealed-crm/testing"
import type { AiProviderMessage } from "../types"
import {
  createOpenAiCompatibleAiProvider,
  type OpenAiCompatibleAiProviderConfig,
} from "./openai-compatible-ai-provider"

/**
 * Hermetic provider tests: every call goes through an injected fake
 * `fetch`, or to the fake endpoint of `@unsealed-crm/testing` inside this
 * process. Nothing here touches the network, and the fake key below is the
 * only credential this repository ever sees.
 */

const FAKE_KEY = "sk-test-not-a-real-key-000000"

type Recorded = { url: string; init: RequestInit }

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

function completionBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    model: "deepseek-v4-flash",
    choices: [{ message: { role: "assistant", content: "four" }, finish_reason: "stop" }],
    usage: { prompt_tokens: 11, completion_tokens: 3, total_tokens: 14 },
    ...overrides,
  }
}

function makeProvider(
  responder: (call: Recorded, index: number) => Response | Promise<Response>,
  overrides: Partial<OpenAiCompatibleAiProviderConfig> = {},
) {
  const calls: Recorded[] = []
  const provider = createOpenAiCompatibleAiProvider({
    baseUrl: "https://gateway.test/v1/",
    apiKey: FAKE_KEY,
    model: "deepseek-v4-flash",
    userAgent: "unsealed-crm-test/1.0",
    retryDelayMs: 0,
    fetch: (async (url: string, init: RequestInit) => {
      const call = { url, init }
      calls.push(call)
      return responder(call, calls.length - 1)
    }) as unknown as typeof globalThis.fetch,
    ...overrides,
  })
  return { provider, calls }
}

function headerOf(call: Recorded | undefined, name: string): string | undefined {
  const headers = call?.init.headers as Record<string, string> | undefined
  return headers?.[name]
}

function bodyOf(call: Recorded | undefined): Record<string, unknown> {
  return JSON.parse(String(call?.init.body ?? "{}")) as Record<string, unknown>
}

const CALL = { id: "call_1", name: "crm_query", arguments: {} }

async function failureOf(pending: Promise<unknown>): Promise<AiProviderError> {
  const error = await pending.catch((err: unknown) => err)
  expect(error).toBeInstanceOf(AiProviderError)
  return error as AiProviderError
}

describe("ai-assistant/openai-compatible-provider", () => {
  test("posts to /chat/completions with the User-Agent every gateway checks", async () => {
    const { provider, calls } = makeProvider(() => jsonResponse(completionBody()))
    const completion = await provider.complete([{ role: "user", content: "2+2?" }])

    expect(calls[0]?.url).toBe("https://gateway.test/v1/chat/completions")
    expect(headerOf(calls[0], "user-agent")).toBe("unsealed-crm-test/1.0")
    expect(headerOf(calls[0], "authorization")).toBe(`Bearer ${FAKE_KEY}`)
    expect(headerOf(calls[0], "content-type")).toBe("application/json")
    expect(completion.text).toBe("four")
    expect(completion.model).toBe("deepseek-v4-flash")
    expect(completion.providerId).toBe("openai-compatible")
    expect(completion.usage).toEqual({ promptTokens: 11, completionTokens: 3, totalTokens: 14 })
    expect(completion.latencyMs).toBeGreaterThanOrEqual(0)
  })

  test("a missing user agent or key is refused at construction", () => {
    const base = { baseUrl: "https://gateway.test/v1", apiKey: FAKE_KEY, model: "m" }
    const build = (config: OpenAiCompatibleAiProviderConfig) =>
      failureOf(
        (async () => {
          createOpenAiCompatibleAiProvider(config)
        })(),
      )
    return Promise.all([
      build({ ...base, userAgent: "  " }).then((error) => {
        expect(error.code).toBe("AI_PROVIDER_NOT_CONFIGURED")
        expect(error.detail).toContain("userAgent is required")
      }),
      build({ ...base, apiKey: "", userAgent: "ua" }).then((error) => {
        expect(error.code).toBe("AI_PROVIDER_NOT_CONFIGURED")
        expect(error.detail).toContain("apiKey is required")
      }),
    ])
  })

  test("tool definitions and tool results map onto the wire format", async () => {
    const { provider, calls } = makeProvider(() =>
      jsonResponse(
        completionBody({
          choices: [
            {
              message: {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: "call_9",
                    type: "function",
                    function: { name: "crm_query", arguments: '{"objectType":"deal"}' },
                  },
                ],
              },
              finish_reason: "tool_calls",
            },
          ],
        }),
      ),
    )

    const completion = await provider.completeWithTools(
      [
        { role: "user", content: "count deals" },
        {
          role: "assistant",
          content: "",
          toolCalls: [{ id: "call_1", name: "crm_query", arguments: { objectType: "deal" } }],
        },
        { role: "tool", content: '{"rows":[]}', toolCallId: "call_1", name: "crm_query" },
      ],
      [{ name: "crm_query", description: "query", parameters: { type: "object" } }],
    )

    const body = bodyOf(calls[0])
    const messages = body.messages as Record<string, unknown>[]
    expect((body.tools as Record<string, unknown>[])[0]).toEqual({
      type: "function",
      function: { name: "crm_query", description: "query", parameters: { type: "object" } },
    })
    expect(body.tool_choice).toBe("auto")
    expect(messages[1]?.content).toBeNull()
    expect(messages[1]?.tool_calls).toEqual([
      {
        id: "call_1",
        type: "function",
        function: { name: "crm_query", arguments: '{"objectType":"deal"}' },
      },
    ])
    expect(messages[2]).toEqual({
      role: "tool",
      tool_call_id: "call_1",
      content: '{"rows":[]}',
    })

    expect(completion.finishReason).toBe("tool_calls")
    expect(completion.toolCalls).toEqual([
      { id: "call_9", name: "crm_query", arguments: { objectType: "deal" } },
    ])
    expect(completion.text).toBe("")
  })

  test("malformed tool arguments degrade to an empty object, not a crash", async () => {
    const { provider } = makeProvider(() =>
      jsonResponse(
        completionBody({
          choices: [
            {
              message: {
                role: "assistant",
                tool_calls: [{ id: "c", function: { name: "crm_query", arguments: "{not json" } }],
              },
              finish_reason: "tool_calls",
            },
          ],
        }),
      ),
    )
    const completion = await provider.completeWithTools([{ role: "user", content: "x" }], [])
    expect(completion.toolCalls[0]?.arguments).toEqual({})
  })

  test("retries a 500 exactly once and then succeeds", async () => {
    const { provider, calls } = makeProvider((_call, index) =>
      index === 0 ? jsonResponse({ error: "boom" }, 500) : jsonResponse(completionBody()),
    )
    const completion = await provider.complete([{ role: "user", content: "x" }])
    expect(calls).toHaveLength(2)
    expect(completion.text).toBe("four")
  })

  test("gives up after the bounded retries", async () => {
    const { provider, calls } = makeProvider(() => jsonResponse({ error: "boom" }, 503))
    await expect(provider.complete([{ role: "user", content: "x" }])).rejects.toMatchObject({
      code: "AI_PROVIDER_UNAVAILABLE",
      status: 503,
    })
    expect(calls).toHaveLength(3)
  })

  test("does not retry an authorisation failure", async () => {
    const { provider, calls } = makeProvider(() =>
      jsonResponse({ error: "unauthorized client detected" }, 401),
    )
    const error = await failureOf(provider.complete([{ role: "user", content: "x" }]))
    expect(error.code).toBe("AI_PROVIDER_UNAUTHORIZED")
    expect(error.retryable).toBe(false)
    expect(calls).toHaveLength(1)
  })

  test("rate limiting is retryable and typed", async () => {
    const { provider, calls } = makeProvider((_call, index) =>
      index === 0 ? jsonResponse({ error: "slow down" }, 429) : jsonResponse(completionBody()),
    )
    await provider.complete([{ role: "user", content: "x" }])
    expect(calls).toHaveLength(2)
  })

  test("a long Retry-After fails at once instead of keeping a person waiting", async () => {
    const { provider, calls } = makeProvider(
      () =>
        new Response("{}", {
          status: 429,
          headers: { "retry-after": "3600" },
        }) as unknown as Response,
    )
    const error = await failureOf(provider.complete([{ role: "user", content: "x" }]))
    expect(error.code).toBe("AI_PROVIDER_RATE_LIMITED")
    expect(calls).toHaveLength(1)
  })

  /** The rule that matters most: a key can never travel in an error. */
  test("the api key never appears in an error, even when echoed back", async () => {
    const { provider } = makeProvider(() =>
      jsonResponse(
        { error: `bad key ${FAKE_KEY} rejected, upstream key sk-upstream-abcdefghijkl` },
        400,
      ),
    )
    const error = await failureOf(provider.complete([{ role: "user", content: "x" }]))
    expect(error.detail).toContain("[redacted]")
    expect(error.detail).not.toContain(FAKE_KEY)
    expect(error.detail).not.toContain("sk-upstream")
    expect(String(error)).not.toContain(FAKE_KEY)
  })

  /** Chats are private, also from whoever reads the server log. */
  test("what a refusal quotes of the conversation is cut out of the detail", async () => {
    const conversation: AiProviderMessage[] = [
      { role: "system", content: "You are Wax. Answer questions about this workspace." },
      { role: "user", content: "Fire Bob on Monday?" },
      {
        role: "assistant",
        content: "",
        toolCalls: [{ id: "c1", name: "crm_query", arguments: { search: "Bob Miller, payroll" } }],
        reasoningContent: "They want to dismiss an employee, so look him up first.",
      },
      {
        role: "tool",
        toolCallId: "c1",
        name: "crm_query",
        content: '{"rows":[{"name":"Bob Miller","salary":51000}]}',
      },
    ]
    for (const status of [200, 400, 401, 422, 429, 500]) {
      const { provider } = makeProvider(({ init }) => {
        const sent = JSON.parse(String(init.body)) as { messages: unknown[] }
        // Newest first, so that none is saved by the limit on a detail.
        const input = sent.messages.slice(1).reverse()
        return jsonResponse({ error: { message: "max 4096 tokens", input } }, status)
      })
      const error = await failureOf(provider.completeWithTools(conversation, []))
      expect(error.detail).toContain("max 4096 tokens")
      expect(error.detail).toContain("[redacted]")
      for (const word of ["Bob", "Monday", "51000", "dismiss", "payroll"]) {
        expect(error.detail).not.toContain(word)
      }
    }
  })

  test("an answer that arrives in a form we cannot read is described, not quoted", async () => {
    const stream = 'data: {"choices":[{"delta":{"content":"Bob earns 51000"}}]}'
    const { provider } = makeProvider(
      () => new Response(stream, { headers: { "content-type": "text/event-stream" } }),
    )
    const error = await failureOf(provider.complete([{ role: "user", content: "x" }]))
    expect(error.code).toBe("AI_PROVIDER_INVALID_RESPONSE")
    expect(error.detail).toBe(
      `answered without JSON: text/event-stream, ${String(stream.length)} characters`,
    )
  })

  /** The owner's rule: only system admins may see which provider is used. */
  test("what the endpoint said is in the detail, never in the message", async () => {
    for (const status of [400, 401, 402, 403, 404, 408, 429, 500, 503]) {
      const { provider } = makeProvider(() =>
        jsonResponse({ error: { message: FAKE_AI_LEAKY_MESSAGE } }, status),
      )
      const error = await failureOf(provider.complete([{ role: "user", content: "x" }]))
      expect(error.message).toBe(AI_PROVIDER_ERROR_MESSAGES[error.code])
      expect(error.detail).toContain(FAKE_AI_LEAKY_MESSAGE)
      expect(error.detail).toContain(String(status))
      expect(error.status).toBe(status)
    }
  })

  test("a transport failure is wrapped, redacted and retried", async () => {
    const { provider, calls } = makeProvider(() => {
      throw new Error(`connect ECONNREFUSED with ${FAKE_KEY}`)
    })
    const error = await failureOf(provider.complete([{ role: "user", content: "x" }]))
    expect(calls).toHaveLength(3)
    expect(error.code).toBe("AI_PROVIDER_UNAVAILABLE")
    expect(error.message).toBe(AI_PROVIDER_ERROR_MESSAGES.AI_PROVIDER_UNAVAILABLE)
    expect(error.detail).toContain("ECONNREFUSED")
    expect(error.detail).not.toContain(FAKE_KEY)
  })

  test("a slow provider times out with a typed error and is not asked twice", async () => {
    const { provider, calls } = makeProvider(
      async (call) =>
        new Promise<Response>((_resolve, reject) => {
          call.init.signal?.addEventListener("abort", () => {
            reject(Object.assign(new Error("aborted"), { name: "AbortError" }))
          })
        }),
      { timeoutMs: 5 },
    )
    const error = await failureOf(provider.complete([{ role: "user", content: "x" }]))
    expect(error.code).toBe("AI_PROVIDER_TIMEOUT")
    expect(calls).toHaveLength(1)
    // The endpoint charges for the prompt it was sent, so the error says so.
    expect(error.usage?.promptTokens).toBe(Math.ceil(String(calls[0]?.init.body).length / 4))
    expect(error.usage?.completionTokens).toBe(0)
  })

  test("a caller abort cancels the call", async () => {
    const controller = new AbortController()
    const { provider } = makeProvider(
      async (call) =>
        new Promise<Response>((_resolve, reject) => {
          call.init.signal?.addEventListener("abort", () => {
            reject(Object.assign(new Error("aborted"), { name: "AbortError" }))
          })
        }),
      { maxRetries: 0 },
    )
    const pending = provider.complete([{ role: "user", content: "x" }], {
      signal: controller.signal,
    })
    controller.abort()
    const error = await failureOf(pending)
    expect(error.code).toBe("AI_PROVIDER_CANCELLED")
    expect(error.usage?.totalTokens).toBeGreaterThan(0)
  })

  test("a caller that is already gone never reaches the endpoint", async () => {
    const { provider, calls } = makeProvider(() => jsonResponse(completionBody()))
    const error = await failureOf(
      provider.complete([{ role: "user", content: "x" }], { signal: AbortSignal.abort() }),
    )
    expect(error.code).toBe("AI_PROVIDER_CANCELLED")
    expect(calls).toHaveLength(0)
    expect(error.usage).toBeNull()
  })

  test("a caller leaving during the wait before a retry stops the retry", async () => {
    const controller = new AbortController()
    const { provider, calls } = makeProvider(
      () => {
        setTimeout(() => {
          controller.abort()
        }, 5)
        return jsonResponse({ error: "busy" }, 503)
      },
      { retryDelayMs: 5_000 },
    )
    const error = await failureOf(
      provider.complete([{ role: "user", content: "x" }], { signal: controller.signal }),
    )
    expect(error.code).toBe("AI_PROVIDER_CANCELLED")
    expect(calls).toHaveLength(1)
  })

  test("a caller's own deadline reads as a timeout, not as a cancellation", async () => {
    const { provider } = makeProvider(
      async (call) =>
        new Promise<Response>((_resolve, reject) => {
          call.init.signal?.addEventListener("abort", () => {
            reject(Object.assign(new Error("aborted"), { name: "AbortError" }))
          })
        }),
    )
    const error = await failureOf(
      provider.complete([{ role: "user", content: "x" }], { signal: AbortSignal.timeout(5) }),
    )
    expect(error.code).toBe("AI_PROVIDER_TIMEOUT")
  })

  test("an HTML page or an error inside a 200 is an invalid response with a detail", async () => {
    const html = makeProvider(() => new Response("<html>sign in</html>"))
    const page = await failureOf(html.provider.complete([{ role: "user", content: "x" }]))
    expect(page.code).toBe("AI_PROVIDER_INVALID_RESPONSE")
    expect(page.detail).toContain("sign in")

    const wrapped = makeProvider(() => jsonResponse({ error: { message: "no credits" } }))
    const error = await failureOf(wrapped.provider.complete([{ role: "user", content: "x" }]))
    expect(error.code).toBe("AI_PROVIDER_INVALID_RESPONSE")
    expect(error.detail).toContain("no credits")
  })

  test("a response with no choices is an invalid-response error", async () => {
    const { provider } = makeProvider(() => jsonResponse({ choices: [] }))
    await expect(provider.complete([{ role: "user", content: "x" }])).rejects.toMatchObject({
      code: "AI_PROVIDER_INVALID_RESPONSE",
    })
  })

  test("usage is estimated when the endpoint reports none, so it still counts", async () => {
    const { provider } = makeProvider(() =>
      jsonResponse({ choices: [{ message: { content: "hi" }, finish_reason: "stop" }] }),
    )
    const { usage } = await provider.complete([{ role: "user", content: "x".repeat(4_000) }])
    expect(usage.promptTokens).toBeGreaterThanOrEqual(1_000)
    expect(usage.completionTokens).toBeGreaterThan(0)
    expect(usage.totalTokens).toBe(usage.promptTokens + usage.completionTokens)
  })

  test("half an emoji never reaches the endpoint or comes back from it", async () => {
    const call = { name: `${"n".repeat(58)}😀 and more`, arguments: '{"q":"😀 \\ud83d"}' }
    const { provider, calls } = makeProvider(() =>
      jsonResponse(
        completionBody({
          choices: [
            { message: { content: "😀 \ud83d!", tool_calls: [{ id: "c", function: call }] } },
          ],
        }),
      ),
    )
    // What cutting a long tool result in the wrong place leaves behind.
    const cut = "😀 and a half \ud83d"
    const completion = await provider.complete([
      { role: "user", content: cut },
      { role: "tool", content: cut, toolCallId: "c", name: "t" },
    ])
    const sent = (bodyOf(calls[0]).messages as { content: string }[]).map((m) => m.content)
    expect(sent).toEqual(["😀 and a half \ufffd", "😀 and a half \ufffd"])
    expect(completion.text).toBe("😀 \ufffd!")
    expect(completion.toolCalls[0]?.arguments).toEqual({ q: "😀 \ufffd" })
    expect(completion.toolCalls[0]?.name).toBe(`${"n".repeat(58)}\ufffd`)
  })

  test("characters Postgres cannot store are dropped from text and arguments", async () => {
    const { provider } = makeProvider(() =>
      jsonResponse(
        completionBody({
          choices: [
            {
              message: {
                content: "a\u0000b",
                tool_calls: [{ id: "c", function: { name: "t", arguments: '{"q":"x\\u0000y"}' } }],
              },
            },
          ],
        }),
      ),
    )
    const completion = await provider.complete([{ role: "user", content: "x" }])
    expect(completion.text).toBe("ab")
    expect(completion.toolCalls[0]?.arguments).toEqual({ q: "xy" })
  })

  test("an endpoint that changes its mind about reasoning is followed both ways", async () => {
    // Vendors have gone from refusing the field to demanding it, and a gateway
    // can send one model name to servers of both kinds.
    let demandsReasoning = false
    const { provider, calls } = makeProvider((call) => {
      const turn = (bodyOf(call).messages as Record<string, unknown>[])[1]
      const hasReasoning = turn !== undefined && "reasoning_content" in turn
      return hasReasoning === demandsReasoning
        ? jsonResponse(completionBody())
        : jsonResponse({ error: { message: "reasoning_content is wrong" } }, 400)
    })
    const step = () =>
      provider.complete([
        { role: "user", content: "x" },
        { role: "assistant", content: "", toolCalls: [CALL], reasoningContent: "thoughts" },
        { role: "tool", content: "{}", toolCallId: CALL.id, name: CALL.name },
      ])
    await step()
    await step()
    expect(calls).toHaveLength(3)
    demandsReasoning = true
    await step()
    await step()
    expect(calls).toHaveLength(6)
  })

  test("a model that wants max_completion_tokens gets it, and is remembered", async () => {
    const { provider, calls } = makeProvider(
      (call) =>
        "max_tokens" in bodyOf(call)
          ? jsonResponse(
              {
                error: {
                  message:
                    "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.",
                },
              },
              400,
            )
          : jsonResponse(completionBody()),
      { maxOutputTokens: 64 },
    )
    await provider.complete([{ role: "user", content: "x" }])
    await provider.complete([{ role: "user", content: "y" }])
    expect(calls).toHaveLength(3)
    expect(bodyOf(calls[1]).max_completion_tokens).toBe(64)
    expect(bodyOf(calls[2]).max_completion_tokens).toBe(64)
  })

  test("temperature and max tokens are forwarded when configured", async () => {
    const { provider, calls } = makeProvider(() => jsonResponse(completionBody()), {
      temperature: 0.2,
      maxOutputTokens: 512,
    })
    await provider.complete([{ role: "user", content: "x" }], { model: "other" })
    const body = bodyOf(calls[0])
    expect(body.model).toBe("other")
    expect(body.temperature).toBe(0.2)
    expect(body.max_tokens).toBe(512)
    expect(body.stream).toBe(false)
  })
})

/* -------------------- reasoning models, over real HTTP -------------------- */

/**
 * The tool loop every AI feature runs: ask, run the tools, hand the turn
 * back, ask again. This is what fails when reasoning is dropped.
 */
describe("ai-assistant/openai-compatible-provider reasoning", () => {
  let fake: FakeAiProvider | null = null

  afterEach(async () => {
    await fake?.stop()
    fake = null
  })

  function connect(options: FakeAiProviderOptions) {
    fake = startFakeAiProvider(options)
    const provider = createOpenAiCompatibleAiProvider({
      baseUrl: fake.baseUrl,
      apiKey: FAKE_AI_API_KEY,
      model: FAKE_AI_MODEL,
      userAgent: "unsealed-crm-test/1.0",
      retryDelayMs: 0,
    })
    return { fake, provider }
  }

  const tools = ["crm_describe_objects", "crm_query"].map((name) => ({
    name,
    description: name,
    parameters: { type: "object" },
  }))

  async function runLoop(
    provider: ReturnType<typeof createOpenAiCompatibleAiProvider>,
    options: { keepReasoning?: boolean } = {},
  ) {
    const messages: AiProviderMessage[] = [{ role: "user", content: "How many deals?" }]
    for (let step = 0; step < 6; step += 1) {
      const completion = await provider.completeWithTools(messages, tools)
      if (completion.toolCalls.length === 0) return { completion, steps: step + 1 }
      messages.push({
        role: "assistant",
        content: completion.text,
        toolCalls: completion.toolCalls,
        ...(options.keepReasoning === false || completion.reasoningContent === undefined
          ? {}
          : { reasoningContent: completion.reasoningContent }),
      })
      for (const call of completion.toolCalls) {
        messages.push({ role: "tool", content: "7", toolCallId: call.id, name: call.name })
      }
    }
    throw new Error("the loop did not finish")
  }

  test("a multi-step loop works when the model wants its reasoning back", async () => {
    const { fake: server, provider } = connect({ dialect: "thinking" })
    const { completion, steps } = await runLoop(provider)
    expect(steps).toBe(3)
    expect(completion.text).toContain("7")
    expect(completion.text).not.toContain("SECRET THOUGHTS")
    const replayed = server.requests[2]?.messages.filter((m) => m.role === "assistant") ?? []
    expect(replayed.map((turn) => turn.reasoning_content)).toEqual([
      "SECRET THOUGHTS",
      "SECRET THOUGHTS",
    ])
  })

  test("dropping the reasoning is what that model refuses (the bug this fixes)", async () => {
    const { provider } = connect({ dialect: "thinking" })
    const error = await failureOf(runLoop(provider, { keepReasoning: false }))
    expect(error.status).toBe(400)
    expect(error.detail).toContain("reasoning_content")
    expect(error.message).not.toContain("reasoning")
  })

  test("an ordinary model never sees the field, even behind a strict validator", async () => {
    const { fake: server, provider } = connect({ dialect: "strict" })
    const { steps } = await runLoop(provider)
    expect(steps).toBe(3)
    expect(server.requests).toHaveLength(3)
    expect(JSON.stringify(server.requests)).not.toContain("reasoning_content")
  })

  test("a model that sends reasoning but refuses it back is served without it", async () => {
    const { fake: server, provider } = connect({ dialect: "thinking_strict" })
    expect((await runLoop(provider)).steps).toBe(3)
    // One refusal, then remembered: 3 steps plus the single repeat.
    expect(server.requests).toHaveLength(4)
  })

  test("when rephrasing does not help, the first refusal is reported", async () => {
    const { provider } = connect({
      dialect: "thinking",
      reply: (request) =>
        request.messages.length > 1
          ? { text: "unreachable" }
          : { toolCalls: [{ name: "crm_query", arguments: {} }] },
    })
    const first = await provider.completeWithTools([{ role: "user", content: "x" }], tools)
    const call = first.toolCalls[0]
    if (!call) throw new Error("expected a tool call")
    const error = await failureOf(
      provider.completeWithTools(
        [
          { role: "user", content: "x" },
          // One turn kept its reasoning and one lost it: refused both ways.
          { role: "assistant", content: "", toolCalls: [call], reasoningContent: "kept" },
          { role: "tool", content: "1", toolCallId: call.id, name: call.name },
          { role: "assistant", content: "", toolCalls: [call] },
          { role: "tool", content: "1", toolCallId: call.id, name: call.name },
        ],
        tools,
      ),
    )
    expect(error.status).toBe(400)
    expect(error.detail).toContain("must be passed back")
  })
})
