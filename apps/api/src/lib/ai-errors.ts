import { AiProviderError } from "@unsealed-crm/ai"
import type { Session } from "@unsealed-crm/auth"
import { canSeeAiModel } from "@unsealed-crm/crm/src/ai-assistant"
import {
  AiBudgetExceededError,
  AiRequestLimitError,
  aiUsagePeriod,
} from "@unsealed-crm/crm/src/ai-usage"
import { ConversationAnalysisFailedError } from "@unsealed-crm/crm/src/conversation-intelligence"
import { errorEnvelope } from "@unsealed-crm/validation"
import type { Context } from "hono"
import type { AppEnv } from "../hono-env"
import { tooManyRequests } from "./rate-limit"

const STATUS: Record<string, 429 | 500 | 502 | 503 | 504> = {
  AI_BUDGET_EXCEEDED: 429,
  AI_PROVIDER_CANCELLED: 503,
  AI_PROVIDER_INVALID_RESPONSE: 502,
  AI_PROVIDER_NOT_CONFIGURED: 503,
  AI_PROVIDER_RATE_LIMITED: 502,
  AI_PROVIDER_RESPONSE_TRUNCATED: 502,
  AI_PROVIDER_TIMEOUT: 504,
  AI_PROVIDER_UNAUTHORIZED: 503,
  AI_PROVIDER_UNAVAILABLE: 502,
  CONVERSATION_ANALYSIS_FAILED: 500,
  CONVERSATION_ANALYSIS_NOT_QUEUED: 503,
}

/**
 * The response for a failed piece of AI work, or null when `err` is not one.
 * Shared by every route that can reach the provider.
 *
 * Only system admins may know which provider or model is behind Wax, and a
 * provider's own words name it. So everybody gets the plain `message`, and
 * `details.reason` is added for system admins alone. Only our own error types
 * are answered here: their messages are written for people.
 */
export function aiErrorResponse(c: Context<AppEnv>, err: unknown) {
  if (err instanceof AiRequestLimitError) {
    return tooManyRequests(c, err.retryAfterSeconds * 1000, err.message)
  }
  const ours =
    err instanceof AiProviderError ||
    err instanceof AiBudgetExceededError ||
    err instanceof ConversationAnalysisFailedError
  if (!ours) return null

  const session = c.get("session") as Session | null
  const reason = "detail" in err ? err.detail : null
  const details = {
    ...(err.code === "AI_BUDGET_EXCEEDED"
      ? { resetsAt: aiUsagePeriod(new Date()).resetsAt.toISOString() }
      : {}),
    ...(reason !== null && canSeeAiModel({ systemRole: session?.user.systemRole })
      ? { reason }
      : {}),
  }
  return c.json(
    errorEnvelope(
      err.code,
      err.message,
      c.get("requestId"),
      Object.keys(details).length === 0 ? undefined : details,
    ),
    STATUS[err.code] ?? 502,
  )
}
