/**
 * A fake OpenAI-compatible endpoint (`POST /v1/chat/completions`).
 *
 * For tests and local runs of the AI features without a real provider: it
 * listens on 127.0.0.1, speaks the real wire format and misbehaves on
 * request. Its error bodies are as careless as real ones — a provider name,
 * a model name, a request id, another language — because the product's rule
 * is that none of that may reach an ordinary user.
 *
 * ```ts
 * const fake = startFakeAiProvider({ dialect: "thinking" })
 * // baseUrl: fake.baseUrl, apiKey: FAKE_AI_API_KEY
 * fake.behave("rate_limited")
 * await fake.stop()
 * ```
 *
 * By hand: `bun packages/testing/src/ai-provider.ts` (PORT, default 4390),
 * then switch it with `POST /behave {"behaviour": "slow"}`.
 */

export const FAKE_AI_API_KEY = "sk-fake-provider-key-0123456789"
export const FAKE_AI_MODEL = "fakeseek-v4-flash"

/** The body a real gateway answered with, provider and request id included. */
export const FAKE_AI_LEAKY_MESSAGE = `无效的令牌 fakeseek.example ${FAKE_AI_MODEL} (request id: 20270102fake)`

/**
 *  - `plain`: an ordinary model. Ignores fields it does not know.
 *  - `thinking`: returns `reasoning_content` and refuses an assistant turn
 *    with tool calls that comes back without it.
 *  - `strict`: an ordinary model behind a validator that refuses any message
 *    carrying `reasoning_content`.
 *  - `thinking_strict`: returns `reasoning_content` but refuses it back.
 */
export type FakeAiDialect = "plain" | "thinking" | "strict" | "thinking_strict"

export type FakeAiBehaviour =
  | "answer"
  | "unauthorized"
  | "rate_limited"
  /** 429 for the first request, then answers. */
  | "rate_limited_once"
  | "unavailable"
  /** Answers after `slowMs`. */
  | "slow"
  /** 422 quoting the newest message, as servers built on FastAPI do. */
  | "quotes_request"
  /** 200 with an HTML page. */
  | "malformed"
  /** 200 with no text and no tool call. */
  | "empty"
  /** Answers, but never says how many tokens it used. */
  | "no_usage"

export type FakeAiMessage = {
  role: string
  content: string | null
  tool_calls?: { id: string; function: { name: string; arguments: string } }[]
  reasoning_content?: string
}

export type FakeAiRequest = {
  model: string
  messages: FakeAiMessage[]
  tools?: { function: { name: string } }[]
  max_tokens?: number
  max_completion_tokens?: number
}

export type FakeAiReply = {
  text?: string
  toolCalls?: { name: string; arguments: Record<string, unknown> }[]
}

export type FakeAiProviderOptions = {
  /** Default 0: any free port. */
  port?: number
  dialect?: FakeAiDialect
  behaviour?: FakeAiBehaviour
  /** Replaces the built-in script. `round` counts tool results so far. */
  reply?: (request: FakeAiRequest, round: number) => FakeAiReply
  /** Tokens reported per answer. Default 1000 in, 100 out. */
  usage?: { prompt: number; completion: number }
  slowMs?: number
}

export type FakeAiProvider = {
  /** What to save as the AI base URL. */
  readonly baseUrl: string
  /** Every completion request that arrived, refused ones included. */
  readonly requests: FakeAiRequest[]
  behave(behaviour: FakeAiBehaviour, dialect?: FakeAiDialect): void
  stop(): Promise<void>
}

/** Looks the schema up, counts the deals, then answers from the result. */
function builtInReply(request: FakeAiRequest, round: number): FakeAiReply {
  const offered = new Set((request.tools ?? []).map((tool) => tool.function.name))
  if (round === 0 && offered.has("crm_describe_objects")) {
    return { toolCalls: [{ name: "crm_describe_objects", arguments: {} }] }
  }
  if (round <= 1 && offered.has("crm_query")) {
    const aggregations = [{ fn: "count" }]
    return {
      toolCalls: [{ name: "crm_query", arguments: { objectType: "deal", aggregations } }],
    }
  }
  if (round > 0) {
    const result = request.messages.filter((message) => message.role === "tool").at(-1)?.content
    return { text: `Here is what I found: ${(result ?? "").slice(0, 400)}` }
  }
  // Call and email analysis: no tools, JSON in the shape the prompt asks for.
  const system = request.messages[0]?.content ?? ""
  if (system.includes('{"summary"')) {
    return { text: '{"summary":"They agreed on a follow-up.","highlights":["Price discussed"]}' }
  }
  if (system.includes('{"label"')) {
    return { text: '{"label":"positive","score":0.6,"rationale":"Friendly tone."}' }
  }
  if (system.includes('{"items"')) {
    return { text: '{"items":[{"title":"Send the quote","owner":null,"dueDate":null}]}' }
  }
  if (system.includes('{"topics"')) return { text: '{"topics":[{"topic":"Pricing","mentions":2}]}' }
  return { text: "Hello from the fake provider." }
}

export function startFakeAiProvider(options: FakeAiProviderOptions = {}): FakeAiProvider {
  let behaviour = options.behaviour ?? "answer"
  let dialect = options.dialect ?? "plain"
  let limitedOnce = false
  let callId = 0
  const requests: FakeAiRequest[] = []
  const reply = options.reply ?? builtInReply
  const usage = options.usage ?? { prompt: 1000, completion: 100 }

  function refuse(status: number, message: string, headers: Record<string, string> = {}) {
    return Response.json({ error: { message, type: "fakeseek_error" } }, { status, headers })
  }

  async function complete(req: Request): Promise<Response> {
    const request = (await req.json()) as FakeAiRequest
    requests.push(request)
    if (req.headers.get("authorization") !== `Bearer ${FAKE_AI_API_KEY}`) {
      return refuse(401, FAKE_AI_LEAKY_MESSAGE)
    }
    if (behaviour === "unauthorized") {
      // Echoes the key, as some gateways do.
      return refuse(401, `${FAKE_AI_LEAKY_MESSAGE} ${req.headers.get("authorization") ?? ""}`)
    }
    if (behaviour === "unavailable") return refuse(503, FAKE_AI_LEAKY_MESSAGE)
    if (behaviour === "rate_limited" || (behaviour === "rate_limited_once" && !limitedOnce)) {
      limitedOnce = true
      return refuse(429, FAKE_AI_LEAKY_MESSAGE, { "retry-after": "0" })
    }
    if (behaviour === "quotes_request") {
      const newest = request.messages.length - 1
      const loc = ["body", "messages", newest]
      const input = request.messages[newest]
      return Response.json({ detail: [{ loc, msg: "Input is not valid", input }] }, { status: 422 })
    }
    if (behaviour === "malformed") {
      return new Response(`<html>${FAKE_AI_LEAKY_MESSAGE}</html>`, {
        headers: { "content-type": "text/html" },
      })
    }

    const turns = request.messages.filter((message) => message.role === "assistant")
    if (
      dialect === "thinking" &&
      turns.some((turn) => turn.tool_calls !== undefined && turn.reasoning_content === undefined)
    ) {
      return refuse(
        400,
        "The reasoning_content in the thinking mode must be passed back to the API",
      )
    }
    if (
      (dialect === "strict" || dialect === "thinking_strict") &&
      turns.some((turn) => turn.reasoning_content !== undefined)
    ) {
      return refuse(400, "messages: Extra inputs are not permitted: reasoning_content")
    }

    if (behaviour === "slow") await Bun.sleep(options.slowMs ?? 15_000)

    const round = request.messages.filter((message) => message.role === "tool").length
    const answer = behaviour === "empty" ? {} : reply(request, round)
    const toolCalls = answer.toolCalls?.map((call) => ({
      id: `call_${String((callId += 1))}`,
      type: "function",
      function: { name: call.name, arguments: JSON.stringify(call.arguments) },
    }))
    return Response.json({
      id: "fake",
      object: "chat.completion",
      model: request.model,
      choices: [
        {
          index: 0,
          finish_reason: toolCalls === undefined ? "stop" : "tool_calls",
          message: {
            role: "assistant",
            content: answer.text ?? null,
            ...(toolCalls === undefined ? {} : { tool_calls: toolCalls }),
            ...(dialect.startsWith("thinking") ? { reasoning_content: "SECRET THOUGHTS" } : {}),
          },
        },
      ],
      ...(behaviour === "no_usage"
        ? {}
        : {
            usage: {
              prompt_tokens: usage.prompt,
              completion_tokens: usage.completion,
              total_tokens: usage.prompt + usage.completion,
            },
          }),
    })
  }

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: options.port ?? 0,
    // A slow answer must not be cut off by the server itself.
    idleTimeout: 0,
    async fetch(req) {
      const { pathname } = new URL(req.url)
      if (pathname === "/v1/chat/completions") return complete(req)
      if (pathname === "/v1/models") {
        return Response.json({ data: [{ id: FAKE_AI_MODEL, is_free: true }] })
      }
      if (pathname === "/behave" && req.method === "POST") {
        const next = (await req.json()) as { behaviour?: FakeAiBehaviour; dialect?: FakeAiDialect }
        behave(next.behaviour ?? behaviour, next.dialect)
        return Response.json({ behaviour, dialect, requests: requests.length })
      }
      return new Response("not found", { status: 404 })
    },
  })

  function behave(next: FakeAiBehaviour, nextDialect?: FakeAiDialect): void {
    behaviour = next
    dialect = nextDialect ?? dialect
    limitedOnce = false
  }

  return {
    baseUrl: `http://127.0.0.1:${String(server.port)}/v1`,
    requests,
    behave,
    stop: async () => {
      await server.stop(true)
    },
  }
}

if (import.meta.main) {
  const fake = startFakeAiProvider({ port: Number(process.env.PORT ?? 4390) })
  console.log(`Fake AI provider on ${fake.baseUrl} (key ${FAKE_AI_API_KEY})`)
}
