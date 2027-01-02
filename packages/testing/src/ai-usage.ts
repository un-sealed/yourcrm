/**
 * In-memory stand-in for `ai-usage-repository`, one workspace at a time. Feed
 * it to the real `createAiSpendGuard`, so that service tests meter and limit
 * calls exactly as production does.
 */
export type FakeAiUsageStore = {
  /** Tokens counted so far. Set it to start from a partly used month. */
  usedTokens: number
  /** The workspace's own allowance; null = the default. */
  overrideTokens: number | null
  /** Every charge, in order: who paid, and how much. */
  charges: { workspaceId: string; actorId: string; month: string; tokens: number }[]
  /** How often a person asked to start something. */
  requests: number
  readWorkspace(workspaceId: string): Promise<{
    workspaceId: string
    workspaceName: string
    usedTokens: number
    overrideTokens: number | null
  }>
  addTokens(input: {
    workspaceId: string
    actorId: string
    month: string
    tokens: number
  }): Promise<void>
  countRequest(): Promise<{ count: number; secondsLeft: number }>
}

export function createFakeAiUsageStore(
  start: { usedTokens?: number; overrideTokens?: number | null } = {},
): FakeAiUsageStore {
  const fake: FakeAiUsageStore = {
    usedTokens: start.usedTokens ?? 0,
    overrideTokens: start.overrideTokens ?? null,
    charges: [],
    requests: 0,
    readWorkspace: async (workspaceId) => ({
      workspaceId,
      workspaceName: "Test workspace",
      usedTokens: fake.usedTokens,
      overrideTokens: fake.overrideTokens,
    }),
    addTokens: async (input) => {
      fake.usedTokens += input.tokens
      fake.charges.push(input)
    },
    countRequest: async () => {
      fake.requests += 1
      return { count: fake.requests, secondsLeft: 90 }
    },
  }
  return fake
}
