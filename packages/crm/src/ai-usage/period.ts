/** The UTC calendar month an allowance covers. */
export type AiUsagePeriod = {
  /** `YYYY-MM-01`, the key usage is stored under. */
  month: string
  start: Date
  resetsAt: Date
}

export function aiUsagePeriod(at: Date): AiUsagePeriod {
  const start = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1))
  return {
    month: start.toISOString().slice(0, 10),
    start,
    resetsAt: new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1)),
  }
}

/** The allowance that applies, or null for none. `0` means "no limit" in both places. */
export function effectiveAiTokenLimit(
  overrideTokens: number | null,
  defaultTokens: number,
): number | null {
  const limit = overrideTokens ?? defaultTokens
  return limit > 0 ? limit : null
}
