/**
 * Wax — the product name of the AI assistant. Users meet "Wax" and a robot
 * icon, never the model behind it: which model answers is installation
 * configuration that only system admins see (Admin → AI). The API already
 * withholds model and provider from everyone else, so the UI has nothing
 * to leak. The system prompt uses the same name (`AI_ASSISTANT_NAME` in
 * `@unsealed-crm/crm`); change both together.
 */
export const WAX = {
  name: "Wax",
  ask: "Ask Wax",
  intro:
    "Wax is the AI assistant built into Unsealed. It answers questions about your CRM using only the records you are allowed to see.",
} as const

/** What a page says while no AI provider is connected. */
export function waxNotice(canSetUp: boolean): {
  title: string
  text: string
  action: string | null
} {
  return {
    title: "Wax is not set up yet",
    text: canSetUp
      ? "Connect an AI provider, and Wax can answer questions about your CRM."
      : "It answers questions about your CRM as soon as it is connected. Everything else works without it.",
    action: canSetUp ? "Set up Wax" : null,
  }
}

/** `GET /api/v1/ai/usage`, for workspace owners and admins. */
export type WaxUsage = {
  usedTokens: number
  /** Null when the workspace has no limit. */
  limitTokens: number | null
  remainingTokens: number | null
  exhausted: boolean
  periodStart: string
  resetsAt: string
}

/** The month starts and ends in UTC on the server, so its first day is named in UTC too. */
function dayOf(iso: string): string {
  return new Date(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  })
}

export function describeWaxUsage(usage: WaxUsage): {
  /** How much of the allowance is gone, 0 to 100. Null without a limit. */
  percent: number | null
  headline: string
  detail: string
} {
  const used = usage.usedTokens.toLocaleString("en-GB")
  if (usage.limitTokens === null) {
    return {
      percent: null,
      headline: `${used} tokens used this month`,
      detail: "Your workspace has no limit.",
    }
  }
  const again = `It starts again on ${dayOf(usage.resetsAt)}.`
  const of = `${used} of ${usage.limitTokens.toLocaleString("en-GB")} tokens.`
  if (usage.exhausted) {
    return { percent: 100, headline: "All used for this month", detail: `${of} ${again}` }
  }
  const share = (usage.usedTokens / usage.limitTokens) * 100
  // Rounding must not turn "a little" into nothing, or "almost all" into all.
  const percent = usage.usedTokens === 0 ? 0 : Math.min(99, Math.max(1, Math.round(share)))
  return { percent, headline: `${String(percent)}% used this month`, detail: `${of} ${again}` }
}
