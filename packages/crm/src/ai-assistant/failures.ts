import { AiProviderError, type AiCompletion, type AiProvider } from "@unsealed-crm/ai"
import { PermissionDeniedError } from "@unsealed-crm/permissions"
import { ZodError } from "zod"
import { AiBudgetExceededError } from "../ai-usage/guard"
import { redactIntegrationSecrets } from "../integrations/service"

/**
 * What a failed piece of AI work may say, and to whom.
 *
 * Shared by the assistant, agents and conversation intelligence, because all
 * three show failures to people AND store them on rows people read later.
 *
 *  - `message` is for everybody. It is either one of our own sentences or a
 *    fallback: an error this file does not know (a database error quotes its
 *    whole statement, a provider error names the provider) never reaches it.
 *  - `detail` is what really happened. It goes to the server log, and to
 *    system admins when the API answers them. It is never stored.
 */

const DETAIL_MAX_CHARS = 500

export type AiFailure = {
  code: string
  message: string
  detail: string | null
  /** HTTP status of the provider's answer, when there was one. */
  status: number | null
}

export type AiFailureLogEntry = AiFailure & {
  /** What was being done. */
  work: "answer" | "agent_run" | "analysis" | "tool" | "change"
  workspaceId: string
  actorId: string | null
  /** The request or run correlation id, to find the line again. */
  requestId: string | null
  /** Row of `ai_runs`, `ai_agent_runs`, `conversation_analyses` or `ai_action_requests`. */
  runId: string | null
  /** Set when `work` is `tool`. */
  tool?: string
}

/**
 * The server log. The three services REQUIRE one: since the real reason is
 * neither stored nor shown, a failure nobody logs could not be explained.
 */
export type AiFailureLog = (entry: AiFailureLogEntry) => void

/**
 * First line only: a database error continues with the values it was given,
 * and those are conversations. Its cause names the constraint.
 */
function reasonOf(err: unknown): string {
  if (!(err instanceof Error)) return String(err)
  const [line] = err.message.split("\n", 1)
  const reason = err.cause instanceof Error ? `${line ?? ""} (${reasonOf(err.cause)})` : line
  return redactIntegrationSecrets(reason ?? "").slice(0, DETAIL_MAX_CHARS)
}

/**
 * The provider, or the failure to answer with when the installation has none.
 * Called where a question, run or analysis STARTS. Everything that only reads
 * takes `null` in its stride, so a new workspace sees empty lists, not errors.
 */
export function requireAiProvider(provider: AiProvider | null): AiProvider {
  if (provider) return provider
  throw new AiProviderError("AI_PROVIDER_NOT_CONFIGURED", {
    detail:
      "No AI connection is active. Add one under Admin → AI, or set AI_API_KEY and AI_DEFAULT_MODEL.",
  })
}

/** No words at all is a failed answer: a model that found nothing says so. */
export function assertAiAnswered(completion: Pick<AiCompletion, "text" | "finishReason">): void {
  if (completion.text.trim() !== "") return
  throw new AiProviderError("AI_PROVIDER_INVALID_RESPONSE", {
    detail: `the answer was empty (finish reason: ${completion.finishReason})`,
  })
}

/** `fallback` is used for everything that is not ours to explain. */
export function describeAiFailure(
  err: unknown,
  fallback: { code: string; message: string },
): AiFailure {
  if (err instanceof AiProviderError) {
    return { code: err.code, message: err.message, detail: err.detail, status: err.status }
  }
  if (err instanceof AiBudgetExceededError) {
    return { code: err.code, message: err.message, detail: null, status: null }
  }
  return { ...fallback, detail: reasonOf(err), status: null }
}

/* -------------------------------- tools --------------------------------- */

export type AiToolFailure = {
  outcome: "denied" | "failed"
  /** What the model is told, next to `message`. */
  code: string
  /** For the model, the stored tool row and the tool panel. */
  message: string
  /** Null when `message` already says it all; otherwise it must be logged. */
  detail: string | null
}

/**
 * Errors our services raise on purpose, in words written for whoever asked:
 * the model corrects its next call with them. Anything else is a fault of
 * ours, a database error quoting its statement for one.
 */
const EXPLAINED_ERRORS: ReadonlySet<string> = new Set([
  "AI_ACTION_FORBIDDEN",
  "AI_ACTION_NOT_APPLICABLE",
  "CONFLICT",
  "NOT_FOUND",
  "VALIDATION_ERROR",
])

function isExplained(code: string): boolean {
  return EXPLAINED_ERRORS.has(code) || code.startsWith("INVALID_")
}

/** `fallback` is what to say about a fault of ours. */
export function describeAiToolFailure(
  err: unknown,
  fallback = "This lookup did not work. Say so instead of guessing the result.",
): AiToolFailure {
  if (err instanceof PermissionDeniedError) {
    return {
      outcome: "denied",
      code: "permission_denied",
      message: err.message,
      detail: null,
    }
  }
  if (err instanceof ZodError) {
    const message = err.issues
      .slice(0, 5)
      .map((issue) => `${issue.path.join(".") || "arguments"}: ${issue.message}`)
      .join("; ")
    return { outcome: "failed", code: "invalid_arguments", message, detail: null }
  }
  const code = err instanceof Error ? (err as Error & { code?: unknown }).code : undefined
  if (err instanceof Error && typeof code === "string" && isExplained(code)) {
    return { outcome: "failed", code, message: err.message.slice(0, 500), detail: null }
  }
  return {
    outcome: "failed",
    code: "tool_failed",
    message: fallback,
    detail: reasonOf(err),
  }
}
