import { AiProviderError, type AiProviderErrorOptions } from "@unsealed-crm/ai"
import { redactIntegrationSecrets } from "../../integrations/service"
import { withoutQuotes } from "../quotes"
import { wellFormed } from "../text"
import type {
  AiCompleteOptions,
  AiCompletionResult,
  AiFinishReasonValue,
  AiProviderMessage,
  AiProviderPort,
  AiProviderToolCall,
  AiProviderToolDefinition,
  AiTokenUsage,
} from "../types"

/**
 * OpenAI-compatible HTTP provider — `POST {baseUrl}/chat/completions`.
 *
 * Plain `fetch`, no SDK: the wire format is stable and shared by OpenAI,
 * OpenRouter, agentrouter, vLLM, Ollama and llama.cpp, so one small client
 * covers every backend Unsealed CRM claims to support (spec 34 §3: BYO
 * provider, local models).
 *
 * ## The User-Agent is not optional
 *
 * Some gateways authorise on the client identity as well as the key and
 * answer `unauthorized client detected` when it is missing or unknown
 * (confirmed empirically against agentrouter). `userAgent` is therefore a
 * **required** config field and is sent on every request. Do not "clean it
 * up" into an optional.
 *
 * ## Errors: a plain message, a private detail
 *
 * Every failure is an `AiProviderError`. Its `message` is picked from the
 * error code and is safe for anybody; what the endpoint really said goes
 * into `detail`, which only system admins and the server log may see.
 *
 * The key exists in exactly two places: the `authorization` header, and the
 * redaction list. Everything that becomes a `detail` — including the body of
 * an error response, which gateways sometimes echo credentials into — passes
 * `redact` first. Nothing here logs, and no caller ever receives the key back.
 *
 * Endpoints also quote the request they refuse. That is somebody's private
 * chat or the model's reasoning, so quotations are cut from everything the
 * endpoint says (see `quotes.ts`).
 *
 * ## Failure handling
 *
 * Failures that cost nothing and may pass (network drop, 408, 429, 5xx) are
 * retried a bounded number of times, waiting as long as `Retry-After` asks
 * when that is short. A timeout is NOT retried: the endpoint was probably
 * still working on the answer, so asking again pays twice and doubles the
 * wait. The per-attempt deadline is `timeoutMs`; a caller `AbortSignal`
 * cancels the whole call including a pending retry.
 *
 * ## Dialects
 *
 * "OpenAI-compatible" endpoints disagree about two fields, and answer 400
 * when they get it wrong:
 *
 *  - `reasoning_content`: reasoning models return it with a tool call and
 *    most of them refuse the next step unless it comes back; a few refuse it
 *    when it does. It is sent back exactly when the model sent it, so a
 *    normal model never sees the field.
 *  - `max_tokens`: newer OpenAI models accept only `max_completion_tokens`.
 *
 * On such a 400 the call is repeated once the other way, and what worked is
 * remembered per model.
 */

export const OPENAI_COMPATIBLE_AI_PROVIDER_ID = "openai-compatible"

const DEFAULT_TIMEOUT_MS = 60_000
const DEFAULT_MAX_RETRIES = 2
const DEFAULT_RETRY_DELAY_MS = 500
/** A longer `Retry-After` than this is not worth keeping a person waiting. */
const MAX_RETRY_DELAY_MS = 10_000
const DETAIL_MAX_CHARS = 500
/** How much of an error body is read: quotations are cut before it is shortened. */
const SAID_MAX_CHARS = 2_000
/** An audit row has 64 characters for its action, `tool.<name>`. Our own names are far shorter. */
const TOOL_NAME_MAX_CHARS = 59
/** Rule of thumb for English text and JSON, used only when usage is missing. */
const CHARS_PER_TOKEN = 4

type Dialect = {
  sendsReasoning: boolean
  outputLimitField: "max_tokens" | "max_completion_tokens"
}

const DEFAULT_DIALECT: Dialect = { sendsReasoning: true, outputLimitField: "max_tokens" }

export type OpenAiCompatibleAiProviderConfig = {
  /** Root of the OpenAI-compatible API, e.g. `https://api.openai.com/v1`. */
  baseUrl: string
  /** Bearer credential. Never logged, never returned, never audited. */
  apiKey: string
  /** Model used when the caller does not override it. */
  model: string
  /** Sent on every request — see the header. Required on purpose. */
  userAgent: string
  timeoutMs?: number
  /** Retries *after* the first attempt. Default 2, i.e. three attempts. */
  maxRetries?: number
  /** First wait between attempts; it grows fourfold per retry. */
  retryDelayMs?: number
  temperature?: number
  maxOutputTokens?: number
  /** Injectable transport. Tests pass a fake; production uses global fetch. */
  fetch?: typeof globalThis.fetch
  /** Overrides the recorded provider id (multi-gateway deployments). */
  id?: string
}

/* ---------------------------- wire mapping ---------------------------- */

type WireToolCall = {
  id?: unknown
  type?: unknown
  function?: { name?: unknown; arguments?: unknown }
}

function toWireMessage(message: AiProviderMessage, dialect: Dialect): Record<string, unknown> {
  const content = wellFormed(message.content)
  if (message.role === "assistant") {
    const toolCalls = message.toolCalls ?? []
    const reasoning =
      dialect.sendsReasoning && message.reasoningContent !== undefined
        ? { reasoning_content: message.reasoningContent }
        : {}
    if (toolCalls.length === 0) {
      return { role: "assistant", content, ...reasoning }
    }
    return {
      role: "assistant",
      content: content === "" ? null : content,
      ...reasoning,
      tool_calls: toolCalls.map((call) => ({
        id: call.id,
        type: "function",
        function: { name: call.name, arguments: JSON.stringify(call.arguments) },
      })),
    }
  }
  if (message.role === "tool") {
    return { role: "tool", tool_call_id: message.toolCallId, content }
  }
  return { role: message.role, content }
}

/** Everything in a request that somebody wrote, looked up or thought. */
function textsOf(messages: readonly AiProviderMessage[]): string[] {
  return messages.flatMap((message) =>
    message.role === "assistant"
      ? [
          message.content,
          message.reasoningContent ?? "",
          ...(message.toolCalls ?? []).map((call) => JSON.stringify(call.arguments)),
        ]
      : [message.content],
  )
}

function toWireTool(tool: AiProviderToolDefinition): Record<string, unknown> {
  return {
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    },
  }
}

function parseToolArguments(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "string" || raw.trim() === "") return {}
  try {
    const parsed: unknown = JSON.parse(raw, (_key, value: unknown) =>
      typeof value === "string" ? wellFormed(value) : value,
    )
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  } catch {
    // A model that emits invalid JSON gets an empty argument object, which
    // the tool's zod schema then rejects with a message it can learn from.
    return {}
  }
}

function readToolCalls(value: unknown): AiProviderToolCall[] {
  if (!Array.isArray(value)) return []
  const calls: AiProviderToolCall[] = []
  value.forEach((entry, index) => {
    const call = entry as WireToolCall
    const name = call.function?.name
    if (typeof name !== "string" || name === "") return
    calls.push({
      id: typeof call.id === "string" && call.id !== "" ? call.id : `call_${String(index)}`,
      // Longer than any real tool, so it was invented and will be refused.
      name: wellFormed(name.slice(0, TOOL_NAME_MAX_CHARS)),
      arguments: parseToolArguments(call.function?.arguments),
    })
  })
  return calls
}

/**
 * For calls whose usage nobody reported. Without it they would be free as far
 * as the workspace's monthly allowance is concerned.
 */
function estimateUsage(sentChars: number, receivedChars: number): AiTokenUsage {
  const promptTokens = Math.ceil(sentChars / CHARS_PER_TOKEN)
  const completionTokens = Math.ceil(receivedChars / CHARS_PER_TOKEN)
  return { promptTokens, completionTokens, totalTokens: promptTokens + completionTokens }
}

function readUsage(value: unknown, sentChars: number, receivedChars: number): AiTokenUsage {
  const usage = (value ?? {}) as Record<string, unknown>
  const count = (key: string) => {
    const raw = usage[key]
    return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0
  }
  const prompt = count("prompt_tokens")
  const completion = count("completion_tokens")
  const total = Math.max(count("total_tokens"), prompt + completion)
  if (total > 0) return { promptTokens: prompt, completionTokens: completion, totalTokens: total }
  return estimateUsage(sentChars, receivedChars)
}

const FINISH_REASONS: Record<string, AiFinishReasonValue> = {
  stop: "stop",
  length: "length",
  tool_calls: "tool_calls",
  function_call: "tool_calls",
  content_filter: "content_filter",
}

function readFinishReason(value: unknown): AiFinishReasonValue {
  return typeof value === "string" ? (FINISH_REASONS[value] ?? "unknown") : "unknown"
}

/** `Retry-After` in milliseconds: seconds or an HTTP date. Null when absent. */
function readRetryAfterMs(response: Response): number | null {
  const raw = response.headers.get("retry-after")
  if (raw === null || raw.trim() === "") return null
  const seconds = Number(raw)
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(raw) - Date.now()
  return Number.isFinite(ms) ? Math.max(0, ms) : null
}

/** Wait, but give up at once when the caller goes away. */
function pause(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      signal?.removeEventListener("abort", done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    if (signal?.aborted) done()
    else signal?.addEventListener("abort", done, { once: true })
  })
}

/* ------------------------------ provider ------------------------------ */

/** An `AiProviderError` plus the wait the endpoint asked for. */
type AttemptFailure = { error: AiProviderError; retryAfterMs: number | null }

export function createOpenAiCompatibleAiProvider(
  config: OpenAiCompatibleAiProviderConfig,
): AiProviderPort {
  const id = config.id ?? OPENAI_COMPATIBLE_AI_PROVIDER_ID
  const endpoint = `${config.baseUrl.replace(/\/+$/, "")}/chat/completions`
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxRetries = Math.max(0, config.maxRetries ?? DEFAULT_MAX_RETRIES)
  const retryDelayMs = config.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS
  const doFetch = config.fetch ?? globalThis.fetch
  const dialects = new Map<string, Dialect>()

  if (config.apiKey.trim() === "") {
    throw new AiProviderError("AI_PROVIDER_NOT_CONFIGURED", {
      detail: "ai provider: apiKey is required (set AI_API_KEY)",
    })
  }
  if (config.userAgent.trim() === "") {
    throw new AiProviderError("AI_PROVIDER_NOT_CONFIGURED", {
      detail:
        "ai provider: userAgent is required (set AI_USER_AGENT) — gateways reject unknown clients",
    })
  }

  /**
   * Make upstream text safe for a `detail`: our key, and anything else that
   * looks like a credential (a gateway may quote the key of ITS upstream).
   */
  function redact(text: string): string {
    return redactIntegrationSecrets(text, config.apiKey, config.apiKey.trim())
      .replace(/\bBearer\s+[^\s"',]+/gi, "Bearer [redacted]")
      .replace(/\b(?:sk|pk|key)-[A-Za-z0-9_-]{12,}/g, "[redacted]")
      .slice(0, DETAIL_MAX_CHARS)
  }

  function failure(
    code: AiProviderError["code"],
    detail: string,
    options: Omit<AiProviderErrorOptions, "detail"> & { retryAfterMs?: number | null } = {},
  ): AttemptFailure {
    const { retryAfterMs, ...rest } = options
    return {
      error: new AiProviderError(code, { ...rest, detail: redact(detail) }),
      retryAfterMs: retryAfterMs ?? null,
    }
  }

  function refused(response: Response, body: string): AttemptFailure {
    const { status } = response
    const said = body.trim() === "" ? "(empty body)" : body
    if (status === 401 || status === 403) {
      return failure("AI_PROVIDER_UNAUTHORIZED", `rejected the key (${String(status)}): ${said}`, {
        status,
      })
    }
    if (status === 429) {
      return failure("AI_PROVIDER_RATE_LIMITED", `rate limited (429): ${said}`, {
        status,
        retryable: true,
        retryAfterMs: readRetryAfterMs(response),
      })
    }
    return failure("AI_PROVIDER_UNAVAILABLE", `request failed (${String(status)}): ${said}`, {
      status,
      retryable: status === 408 || status >= 500,
      retryAfterMs: readRetryAfterMs(response),
    })
  }

  /**
   * Did the caller stop the call, and why? Null while nobody did. `usage` is
   * what the call cost anyway: nothing unless it was already sent.
   */
  function stopped(signal: AbortSignal | undefined, usage?: AiTokenUsage): AttemptFailure | null {
    if (!signal?.aborted) return null
    // A caller's own deadline (`AbortSignal.timeout`) is a timeout to people.
    const reason = signal.reason as { name?: unknown } | undefined
    return reason?.name === "TimeoutError"
      ? failure("AI_PROVIDER_TIMEOUT", "the caller's deadline passed", { usage })
      : failure("AI_PROVIDER_CANCELLED", "the caller went away", { usage })
  }

  /** One HTTP round-trip: the parsed body, or why there is none. */
  async function attempt(
    body: string,
    clean: (said: string) => string,
    signal: AbortSignal | undefined,
  ): Promise<{ payload: unknown } | AttemptFailure> {
    const before = stopped(signal)
    if (before) return before

    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, timeoutMs)
    const onAbort = () => {
      controller.abort()
    }
    signal?.addEventListener("abort", onAbort, { once: true })

    try {
      const response = await doFetch(endpoint, {
        method: "POST",
        headers: {
          authorization: `Bearer ${config.apiKey}`,
          "content-type": "application/json",
          accept: "application/json",
          // Required: some gateways authorise on the client identity too.
          "user-agent": config.userAgent,
        },
        body,
        signal: controller.signal,
      })
      const text = await response.text()
      if (!response.ok) return refused(response, clean(text))
      try {
        return { payload: JSON.parse(text) as unknown }
      } catch {
        // A web page says what is wrong. Anything else may be the answer
        // itself, sent as a stream for example, and that is private.
        const type = response.headers.get("content-type") ?? "no content type"
        const said = text.trimStart().startsWith("<")
          ? clean(text)
          : `${type}, ${String(text.length)} characters`
        return failure("AI_PROVIDER_INVALID_RESPONSE", `answered without JSON: ${said}`)
      }
    } catch (err) {
      const usage = estimateUsage(body.length, 0)
      const stop = stopped(signal, usage)
      if (stop) return stop
      if (timedOut) {
        return failure("AI_PROVIDER_TIMEOUT", `no answer within ${String(timeoutMs)}ms`, { usage })
      }
      return failure(
        "AI_PROVIDER_UNAVAILABLE",
        `unreachable: ${err instanceof Error ? err.message : String(err)}`,
        { retryable: true },
      )
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener("abort", onAbort)
    }
  }

  async function attemptWithRetries(
    body: string,
    clean: (said: string) => string,
    signal: AbortSignal | undefined,
  ): Promise<{ payload: unknown } | AttemptFailure> {
    for (let retry = 0; ; retry += 1) {
      const result = await attempt(body, clean, signal)
      if ("payload" in result) return result
      const { error, retryAfterMs } = result
      const waitMs = retryAfterMs ?? retryDelayMs * 4 ** retry
      if (!error.retryable || retry >= maxRetries || waitMs > MAX_RETRY_DELAY_MS) return result
      await pause(waitMs, signal)
    }
  }

  /**
   * The other way to phrase a request this endpoint answered 400 to, or null
   * when there is none left. `original` is how the call was phrased first:
   * each field changes once per call, whichever way it was remembered.
   */
  function otherDialect(
    error: AiProviderError,
    dialect: Dialect,
    original: Dialect,
    sent: { reasoning: boolean; outputLimit: boolean },
  ): Dialect | null {
    if (error.status !== 400 && error.status !== 422) return null
    const wantsOtherLimit = error.detail?.includes("max_completion_tokens") ?? false
    if (sent.outputLimit && dialect.outputLimitField === "max_tokens" && wantsOtherLimit) {
      return { ...dialect, outputLimitField: "max_completion_tokens" }
    }
    if (sent.reasoning && dialect.sendsReasoning === original.sendsReasoning) {
      return { ...dialect, sendsReasoning: !dialect.sendsReasoning }
    }
    return null
  }

  async function request(
    messages: readonly AiProviderMessage[],
    tools: readonly AiProviderToolDefinition[],
    opts: AiCompleteOptions | undefined,
  ): Promise<AiCompletionResult> {
    const startedAt = Date.now()
    const model = opts?.model ?? config.model
    const temperature = opts?.temperature ?? config.temperature
    const maxOutputTokens = opts?.maxOutputTokens ?? config.maxOutputTokens
    const sent = {
      reasoning: messages.some((m) => m.role === "assistant" && m.reasoningContent !== undefined),
      outputLimit: maxOutputTokens !== undefined,
    }

    /** The endpoint's own words, without what it quotes of this request. */
    const clean = (said: string) => withoutQuotes(said.slice(0, SAID_MAX_CHARS), textsOf(messages))

    const original = dialects.get(model) ?? DEFAULT_DIALECT
    let dialect = original
    let firstRefusal: AiProviderError | null = null
    for (;;) {
      const current = dialect
      const body = JSON.stringify({
        model,
        messages: messages.map((message) => toWireMessage(message, current)),
        stream: false,
        ...(temperature === undefined ? {} : { temperature }),
        ...(maxOutputTokens === undefined ? {} : { [current.outputLimitField]: maxOutputTokens }),
        ...(tools.length === 0 ? {} : { tools: tools.map(toWireTool), tool_choice: "auto" }),
      })
      const result = await attemptWithRetries(body, clean, opts?.signal)
      if ("payload" in result) {
        if (firstRefusal !== null) dialects.set(model, dialect)
        return toCompletion(result.payload, model, body.length, Date.now() - startedAt, clean)
      }
      const next = otherDialect(result.error, dialect, original, sent)
      // When rephrasing did not help, the first refusal is the real reason.
      if (next === null) {
        const sameKind = result.error.code === firstRefusal?.code
        throw firstRefusal !== null && sameKind ? firstRefusal : result.error
      }
      firstRefusal ??= result.error
      dialect = next
    }
  }

  function toCompletion(
    payload: unknown,
    requestedModel: string,
    sentChars: number,
    latencyMs: number,
    clean: (said: string) => string,
  ): AiCompletionResult {
    const root = (payload ?? {}) as Record<string, unknown>
    const choices = Array.isArray(root.choices) ? root.choices : []
    if (choices.length === 0) {
      // Some gateways answer 200 with an `error` object instead of choices.
      const said = root.error === undefined ? "no choices" : clean(JSON.stringify(root.error))
      throw failure("AI_PROVIDER_INVALID_RESPONSE", `answered without a choice: ${said}`).error
    }
    const first = (choices[0] ?? {}) as Record<string, unknown>
    const message = (first.message ?? {}) as Record<string, unknown>
    const text = typeof message.content === "string" ? wellFormed(message.content) : ""
    const reasoning = message.reasoning_content
    const answerChars = JSON.stringify(message).length
    return {
      text,
      toolCalls: readToolCalls(message.tool_calls),
      finishReason: readFinishReason(first.finish_reason),
      ...(typeof reasoning === "string" ? { reasoningContent: reasoning } : {}),
      model: typeof root.model === "string" ? root.model : requestedModel,
      providerId: id,
      usage: readUsage(root.usage, sentChars, answerChars),
      latencyMs,
    }
  }

  return {
    id,
    defaultModel: config.model,
    complete: (messages, opts) => request(messages, [], opts),
    completeWithTools: (messages, tools, opts) => request(messages, tools, opts),
  }
}
