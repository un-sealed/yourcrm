/**
 * `AiProvider` — the LLM provider port every AI feature in Unsealed CRM is built
 * on (spec 34-ai-assistant, P0).
 *
 * ONE PORT, MANY BACKENDS
 * -----------------------
 * A provider is any object that can turn a message list into text plus token
 * usage. Nothing above this line knows whether the bytes came from an
 * OpenAI-compatible HTTP endpoint, a local Ollama, or the deterministic stub
 * the tests run on. Downstream agents (AI agents, conversation intelligence,
 * MCP) depend on THIS type and receive an instance by injection — they never
 * construct one, never read `AI_API_KEY`, and never call `fetch` themselves.
 *
 * DESIGN RULES BAKED INTO THE SHAPE
 * ---------------------------------
 *  1. **Usage is not optional.** Every call returns {@link AiUsage} and
 *     `latencyMs`, because every call counts against the workspace's monthly
 *     allowance. An endpoint that reports no usage has it estimated, never
 *     zero and never `null` — callers should not branch on accounting.
 *  2. **Attribution travels with the answer.** `model` and `providerId` come
 *     back on the completion (not just from config), so a stored message can
 *     always name the model that produced it even after the workspace
 *     switches models mid-conversation.
 *  3. **Tools are described, never executed, here.** `completeWithTools`
 *     returns the calls the model *wants*; running them — under the caller's
 *     permissions — is the assistant service's job. A provider never touches
 *     CRM data.
 *  4. **An error message never names the provider.** Only system admins may
 *     know which provider or model answers, so {@link AiProviderError} picks
 *     its own plain `message` from its code and takes the upstream text as a
 *     separate `detail`. A caller that shows or stores `message` cannot leak
 *     by accident; `detail` goes to the server log and to system admins.
 *  5. **No secret ever reaches an error.** Implementations run every `detail`
 *     through a redactor before they throw.
 *  6. **Streaming is a P1 extension, not a second port.** It arrives as an
 *     optional `streamComplete()` member on this same type so that existing
 *     implementations stay valid.
 *
 * WHERE THE IMPLEMENTATIONS LIVE
 * ------------------------------
 * In `packages/crm/src/ai-assistant/providers/` (OpenAI-compatible HTTP and
 * the deterministic stub). They redact with the integrations module's helper,
 * and this package stays free of dependencies.
 */

/** Conversation roles the port accepts. Mirrors the OpenAI chat contract. */
export type AiMessageRole = "system" | "user" | "assistant" | "tool"

/**
 * One tool invocation requested by the model. `arguments` is already parsed
 * JSON: providers own the wire format, callers never re-parse strings.
 */
export type AiToolCall = {
  /** Provider-assigned id. Echoed back on the matching tool result message. */
  id: string
  name: string
  arguments: Record<string, unknown>
}

/**
 * A message in provider form. Deliberately *not* the `ai_messages` row shape:
 * persistence belongs to the assistant service, which maps between the two.
 */
export type AiMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string }
  | {
      role: "assistant"
      content: string
      toolCalls?: readonly AiToolCall[]
      /**
       * The reasoning the model returned with this turn, handed back
       * unchanged on the next step of the SAME run. Reasoning models reject a
       * replayed tool-call turn without it. It is working memory of one run:
       * never stored, never logged, never shown.
       */
      reasoningContent?: string
    }
  | { role: "tool"; content: string; toolCallId: string; name: string }

/**
 * A tool offered to the model. `parameters` is a JSON Schema object — the
 * lingua franca of every tool-calling API and of the MCP SDK, so the same
 * definition can be exposed over MCP without translation.
 */
export type AiToolDefinition = {
  name: string
  description: string
  parameters: Record<string, unknown>
}

/**
 * Token accounting for one call. Always present: when the endpoint reports
 * nothing, the implementation estimates it from the text, so that a silent
 * endpoint cannot slip under a spend limit.
 */
export type AiUsage = {
  promptTokens: number
  completionTokens: number
  totalTokens: number
}

export type AiFinishReason = "stop" | "length" | "tool_calls" | "content_filter" | "unknown"

export type AiCompleteOptions = {
  /** Overrides the provider's default model for this call only. */
  model?: string
  temperature?: number
  maxOutputTokens?: number
  /** Caller-owned cancellation, composed with the provider's own timeout. */
  signal?: AbortSignal
  /** Request id, for provider-side log correlation. Never a secret. */
  correlationId?: string
}

/** The single return shape of both port methods. */
export type AiCompletion = {
  /** Assistant text. Empty string when the model only asked for tools. */
  text: string
  /** Tools the model wants run. Always an array — empty when none. */
  toolCalls: AiToolCall[]
  finishReason: AiFinishReason
  /**
   * Present only when the model sent its reasoning separately. Goes back to
   * the model through {@link toAssistantTurn}, and nowhere else — see
   * `AiMessage`.
   */
  reasoningContent?: string
  /** The model that actually answered (attribution, spec 34 §14). */
  model: string
  /** Provider that answered, e.g. `openai-compatible` or `stub`. */
  providerId: string
  usage: AiUsage
  /** Wall-clock duration measured by the provider, for `ai_runs.latency_ms`. */
  latencyMs: number
}

/**
 * The port. Two methods, both returning {@link AiCompletion}:
 *
 * ```ts
 * const answer = await provider.complete([{ role: "user", content: "hi" }])
 * const step = await provider.completeWithTools(messages, tools, { model })
 * ```
 */
export type AiProvider = {
  /** Stable identifier, recorded on every `ai_runs` row. */
  readonly id: string
  /** Model used when `opts.model` is omitted. Recorded for attribution. */
  readonly defaultModel: string
  complete(messages: readonly AiMessage[], opts?: AiCompleteOptions): Promise<AiCompletion>
  completeWithTools(
    messages: readonly AiMessage[],
    tools: readonly AiToolDefinition[],
    opts?: AiCompleteOptions,
  ): Promise<AiCompletion>
}

/** Failure taxonomy callers can branch on without parsing messages. */
export const AI_PROVIDER_ERROR_CODES = [
  "AI_PROVIDER_UNAVAILABLE",
  "AI_PROVIDER_TIMEOUT",
  /** The caller went away (closed the page), so the call was stopped. */
  "AI_PROVIDER_CANCELLED",
  "AI_PROVIDER_UNAUTHORIZED",
  "AI_PROVIDER_RATE_LIMITED",
  "AI_PROVIDER_INVALID_RESPONSE",
  "AI_PROVIDER_NOT_CONFIGURED",
] as const

export type AiProviderErrorCode = (typeof AI_PROVIDER_ERROR_CODES)[number]

/**
 * What a person is told for each failure. Plain wording, no provider, no
 * model, no status code and no setup instructions: these strings are shown to
 * every user and stored on rows they can read later.
 */
export const AI_PROVIDER_ERROR_MESSAGES: Record<AiProviderErrorCode, string> = {
  AI_PROVIDER_UNAVAILABLE: "Wax is unavailable right now. Please try again in a few minutes.",
  AI_PROVIDER_TIMEOUT: "Wax took too long to answer. Please try again.",
  AI_PROVIDER_CANCELLED: "Wax was stopped before it could answer.",
  AI_PROVIDER_UNAUTHORIZED: "Wax is unavailable right now. Please try again in a few minutes.",
  AI_PROVIDER_RATE_LIMITED: "Wax is busy right now. Please try again in a minute.",
  AI_PROVIDER_INVALID_RESPONSE: "Wax could not finish that answer. Please try again.",
  AI_PROVIDER_NOT_CONFIGURED: "Wax is not set up yet.",
}

export type AiProviderErrorOptions = {
  /**
   * What really happened, for the server log and system admins. Must already
   * be redacted by the thrower: this class does no redaction of its own, so
   * that exactly one place (the provider) is responsible for never letting a
   * key, or what the endpoint quotes of a private conversation, escape.
   */
  detail?: string | null
  /** HTTP status when the failure came from a response. */
  status?: number | null
  /** True when a retry could plausibly succeed. */
  retryable?: boolean
  /**
   * Set when the call was sent and then given up on (timeout, caller gone):
   * the endpoint charges for it although no usage ever came back. Estimated.
   */
  usage?: AiUsage | null
}

/**
 * Provider failure. There is no way to pass a custom `message`: it always
 * comes from {@link AI_PROVIDER_ERROR_MESSAGES}, so upstream text can only
 * travel in `detail`.
 */
export class AiProviderError extends Error {
  readonly code: AiProviderErrorCode
  readonly detail: string | null
  readonly status: number | null
  readonly retryable: boolean
  readonly usage: AiUsage | null

  constructor(code: AiProviderErrorCode, options: AiProviderErrorOptions = {}) {
    super(AI_PROVIDER_ERROR_MESSAGES[code])
    this.name = "AiProviderError"
    this.code = code
    this.detail = options.detail ?? null
    this.status = options.status ?? null
    this.retryable = options.retryable ?? false
    this.usage = options.usage ?? null
  }
}

/**
 * A completion as the assistant message to replay on the next step of the same
 * run. Every tool loop builds its turns with this: leaving the reasoning out
 * makes reasoning models refuse the second step.
 */
export function toAssistantTurn(completion: AiCompletion): AiMessage {
  return {
    role: "assistant",
    content: completion.text,
    toolCalls: completion.toolCalls,
    ...(completion.reasoningContent === undefined
      ? {}
      : { reasoningContent: completion.reasoningContent }),
  }
}

/** Zero usage. Use instead of `null` so accounting is always additive. */
export function emptyAiUsage(): AiUsage {
  return { promptTokens: 0, completionTokens: 0, totalTokens: 0 }
}

/** Fold usage across the steps of one multi-turn tool loop. */
export function sumAiUsage(parts: readonly AiUsage[]): AiUsage {
  return parts.reduce<AiUsage>(
    (acc, part) => ({
      promptTokens: acc.promptTokens + part.promptTokens,
      completionTokens: acc.completionTokens + part.completionTokens,
      totalTokens: acc.totalTokens + part.totalTokens,
    }),
    emptyAiUsage(),
  )
}
