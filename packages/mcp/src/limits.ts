import { wellFormed } from "@unsealed-crm/crm/src/ai-assistant/text"

/**
 * How much one call may return, and how much of it is kept in the audit log.
 *
 * The row limits of the services bound the number of records, not their size:
 * a hundred rows with long texts are megabytes. Assistants cut such an answer
 * off somewhere in the middle, and then nobody knows what is missing.
 */

/** About 15,000 tokens, below what common assistants accept from one call. */
export const MCP_RESULT_MAX_CHARS = 60_000
const TEXT_MAX_CHARS = 2_000

/** Enough to see what was asked. The records themselves are in the CRM. */
const AUDITED_ARGUMENTS_MAX_CHARS = 4_000

/** Real arguments are a few levels deep. */
const ARGUMENTS_MAX_DEPTH = 20

/**
 * A megabyte holds half a million brackets inside each other. Turning those into
 * text ends in an overflowing stack, and until then, half a second, this process
 * answers nobody else. So every call is checked for it first.
 */
export function isNestedTooDeep(value: unknown, levels = ARGUMENTS_MAX_DEPTH): boolean {
  if (typeof value !== "object" || value === null) return false
  if (levels === 0) return true
  return Object.values(value).some((entry) => isNestedTooDeep(entry, levels - 1))
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** Apply `change` to every text in a JSON value. */
function mapTexts(value: unknown, change: (text: string) => string): unknown {
  if (typeof value === "string") return change(value)
  if (Array.isArray(value)) return value.map((entry) => mapTexts(entry, change))
  // Dates and the like have a JSON form of their own; leave them alone.
  if (isRecord(value) && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [change(key), mapTexts(entry, change)]),
    )
  }
  return value
}

function shorten(text: string): string {
  return text.length <= TEXT_MAX_CHARS ? text : `${text.slice(0, TEXT_MAX_CHARS)}… [shortened]`
}

/**
 * The same answer, with long texts shortened and as many rows as fit. Says so
 * in the answer whenever rows are missing.
 */
export function limitResult(result: unknown, maxChars = MCP_RESULT_MAX_CHARS): unknown {
  if (!isRecord(result)) return result
  const key = ["rows", "data"].find((name) => Array.isArray(result[name]))
  if (key === undefined) return result

  const rows = (result[key] as unknown[]).map((row) => mapTexts(row, shorten))
  let charsLeft = maxChars - JSON.stringify({ ...result, [key]: [] }).length
  let kept = 0
  for (const row of rows) {
    charsLeft -= (JSON.stringify(row) ?? "null").length + 1
    if (charsLeft < 0) break
    kept += 1
  }
  if (kept === rows.length) return { ...result, [key]: rows }
  return {
    ...result,
    [key]: rows.slice(0, kept),
    ...("rowCount" in result ? { rowCount: kept } : {}),
    truncated: true,
    note: `Only the first ${String(kept)} of ${String(rows.length)} are shown, because the whole answer would be too long. Ask for fewer columns, add a filter or lower the limit.`,
  }
}

/**
 * The arguments as the audit row keeps them. A call may carry up to a megabyte,
 * and characters Postgres refuses to store would cost us the row.
 */
export function auditedArguments(args: Record<string, unknown>): unknown {
  const names = Object.keys(args)
    .slice(0, 20)
    .map((name) => wellFormed(name).slice(0, 64))
  if (isNestedTooDeep(args)) return { tooDeepToKeep: true, names }
  const size = JSON.stringify(args).length
  if (size <= AUDITED_ARGUMENTS_MAX_CHARS) return mapTexts(args, wellFormed)
  return { tooLongToKeep: true, characters: size, names }
}
