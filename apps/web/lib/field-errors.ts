import { ApiError } from "./api-client"

/**
 * What the API has to say about one field, to show next to it: the answer to
 * a value that is wrong (400) or already taken (409) names the field in
 * `details.fieldErrors`.
 */
export function fieldErrorOf(err: unknown, field: string): string | undefined {
  if (!(err instanceof ApiError)) return undefined
  const details = err.details as { fieldErrors?: Record<string, unknown> } | null | undefined
  const messages = details?.fieldErrors?.[field]
  const first: unknown = Array.isArray(messages) ? messages[0] : undefined
  return typeof first === "string" ? first : undefined
}
