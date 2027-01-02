import { AiProviderError } from "@unsealed-crm/ai"
import { aiUsagePeriod, effectiveAiTokenLimit } from "./period"
import type { AiSpender, AiSpendGuard, AiSpendGuardDeps } from "./types"

const DEFAULT_REQUESTS_PER_WINDOW = 30
const DEFAULT_WINDOW_SECONDS = 300

const resetDay = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  timeZone: "UTC",
})

/**
 * The workspace used its month. The text is shown to everybody and stored on
 * runs, so it names the day instead of saying "next month".
 */
export class AiBudgetExceededError extends Error {
  readonly code = "AI_BUDGET_EXCEEDED"
  constructor(readonly resetsAt: Date) {
    super(
      `Your workspace has used all of its Wax allowance for this month. It starts again on ${resetDay.format(resetsAt)}.`,
    )
    this.name = "AiBudgetExceededError"
  }
}

/** One person started too much in a short time. */
export class AiRequestLimitError extends Error {
  readonly code = "RATE_LIMITED"
  constructor(readonly retryAfterSeconds: number) {
    const minutes = Math.ceil(retryAfterSeconds / 60)
    super(
      `That is a lot of requests to Wax in a short time. Please try again in ${
        minutes === 1 ? "a minute" : `${String(minutes)} minutes`
      }.`,
    )
    this.name = "AiRequestLimitError"
  }
}

/** See `AiSpendGuard`. Not user-callable, so there is no permission check here. */
export function createAiSpendGuard(deps: AiSpendGuardDeps): AiSpendGuard {
  const now = deps.now ?? (() => new Date())
  const requestsPerWindow = deps.requestsPerWindow ?? DEFAULT_REQUESTS_PER_WINDOW
  const windowSeconds = deps.windowSeconds ?? DEFAULT_WINDOW_SECONDS

  async function assertAllowanceLeft(workspaceId: string): Promise<void> {
    const period = aiUsagePeriod(now())
    const usage = await deps.store.readWorkspace(workspaceId, period.month)
    const limit = effectiveAiTokenLimit(
      usage?.overrideTokens ?? null,
      deps.defaultMonthlyTokenLimit,
    )
    if (limit !== null && (usage?.usedTokens ?? 0) >= limit) {
      throw new AiBudgetExceededError(period.resetsAt)
    }
  }

  return {
    async admit(person: AiSpender) {
      await assertAllowanceLeft(person.workspaceId)
      const { count, secondsLeft } = await deps.store.countRequest({
        ...pick(person),
        month: aiUsagePeriod(now()).month,
        windowSeconds,
      })
      if (count > requestsPerWindow) throw new AiRequestLimitError(secondsLeft)
    },

    async spend(person, call) {
      await assertAllowanceLeft(person.workspaceId)
      const count = (tokens: number) =>
        deps.store.addTokens({ ...pick(person), month: aiUsagePeriod(now()).month, tokens })
      try {
        const completion = await call()
        await count(completion.usage.totalTokens)
        return completion
      } catch (err) {
        // Closing the page just before the answer must not make it free.
        if (err instanceof AiProviderError && err.usage) await count(err.usage.totalTokens)
        throw err
      }
    },
  }
}

/** Callers pass their whole service context; only these two are stored. */
function pick(person: AiSpender): AiSpender {
  return { workspaceId: person.workspaceId, actorId: person.actorId }
}
