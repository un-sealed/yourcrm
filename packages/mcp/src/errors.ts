import { describeAiToolFailure } from "@unsealed-crm/crm/src/ai-assistant"
import { PermissionDeniedError } from "@unsealed-crm/permissions"

/**
 * What a refused or failed call says.
 *
 * The reader is an assistant outside our control and the person behind it, so
 * a message is either written for them or it is a fixed sentence. Text from an
 * error nobody here knows never goes out: a database error, for one, quotes
 * its whole statement with the values.
 */

/** A refusal worded for the caller. */
export class McpCallError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = "McpCallError"
  }
}

export class McpUnknownToolError extends McpCallError {
  constructor(name: string) {
    super("NOT_FOUND", `unknown tool: ${name.slice(0, 100)}`)
    this.name = "McpUnknownToolError"
  }
}

export class McpTooManyCallsError extends McpCallError {
  constructor(readonly retryAfterMs: number) {
    const seconds = Math.max(1, Math.ceil(retryAfterMs / 1000))
    super(
      "RATE_LIMITED",
      `Too many calls in a short time. Wait ${String(seconds)} seconds, then continue.`,
    )
    this.name = "McpTooManyCallsError"
  }
}

export type McpFailure = {
  code: string
  message: string
  /** True when the cause is ours: the host has to log it, the caller only learns that it happened. */
  fault: boolean
}

export const FAULT_MESSAGE = "Something went wrong in Unsealed CRM. Try again in a moment."

export function describeMcpFailure(err: unknown): McpFailure {
  if (err instanceof McpCallError) return { code: err.code, message: err.message, fault: false }
  if (err instanceof PermissionDeniedError) {
    return { code: err.code, message: explainDenial(err), fault: false }
  }
  const failure = describeAiToolFailure(err, FAULT_MESSAGE)
  return {
    code: CODES[failure.code] ?? failure.code,
    message: failure.message,
    fault: failure.detail !== null,
  }
}

/** The assistant's names for these two outcomes, in the words the HTTP API uses. */
const CODES: Record<string, string> = {
  invalid_arguments: "BAD_REQUEST",
  tool_failed: "INTERNAL",
}

function explainDenial(err: PermissionDeniedError): string {
  // Services that give a reason wrote it for people. The default text names
  // our own vocabulary only.
  if (!err.message.startsWith("Forbidden: ")) return err.message
  const { role, action, object } = err.ctx
  const what = [action.replaceAll("_", " "), object?.replaceAll("_", " ")].filter(Boolean).join(" ")
  return `This API key has the role "${role ?? "viewer"}", which does not allow this: ${what}.`
}
