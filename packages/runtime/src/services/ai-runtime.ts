import { AiProviderError, type AiProvider } from "@unsealed-crm/ai"
import { loadEnv } from "@unsealed-crm/config"
import {
  createOpenAiCompatibleAiProvider,
  OPENAI_COMPATIBLE_AI_PROVIDER_ID,
  type AiFailureLog,
} from "@unsealed-crm/crm/src/ai-assistant"
import {
  createAiSpendGuard,
  type AiSpendGuard,
  type AiUsageStore,
} from "@unsealed-crm/crm/src/ai-usage"
import { getDb } from "@unsealed-crm/database"
import { createAiConnectionsRepository } from "@unsealed-crm/database/src/repositories/ai-connections-repository"
import { createAiUsageRepository } from "@unsealed-crm/database/src/repositories/ai-usage-repository"
import { logger } from "@unsealed-crm/observability"

/**
 * Which AI endpoint the installation talks to right now.
 *
 * The ACTIVE saved connection (system admin → AI, `ai_connections`) wins for
 * every workspace; with none, the `AI_BASE_URL` / `AI_API_KEY` /
 * `AI_DEFAULT_MODEL` environment is the fallback. Resolved per request, so a
 * switch takes effect on the next request with no restart.
 */
export type AiRuntimeConfig = {
  baseUrl: string
  /** Null when the saved key cannot be opened with this ENCRYPTION_KEY. */
  apiKey: string | null
  model: string
  userAgent: string
  timeoutMs: number
  source: "connection" | "environment"
  /** Changes whenever the endpoint, key or model does — the cache key. */
  fingerprint: string
}

let repository: ReturnType<typeof createAiConnectionsRepository> | null = null

export async function resolveAiRuntimeConfig(): Promise<AiRuntimeConfig | null> {
  const env = loadEnv()
  const shared = { userAgent: env.AI_USER_AGENT, timeoutMs: env.AI_REQUEST_TIMEOUT_MS }
  repository ??= createAiConnectionsRepository()
  const active = await repository.findActiveWithKey(getDb())
  if (active) {
    return {
      ...shared,
      baseUrl: active.baseUrl,
      apiKey: active.apiKey,
      model: active.model,
      source: "connection",
      fingerprint: `connection:${active.id}:${active.updatedAt.getTime()}`,
    }
  }
  if (!env.AI_API_KEY || !env.AI_DEFAULT_MODEL) return null
  return {
    ...shared,
    baseUrl: env.AI_BASE_URL,
    apiKey: env.AI_API_KEY,
    model: env.AI_DEFAULT_MODEL,
    source: "environment",
    fingerprint: "environment",
  }
}

/** The token meter and the allowances, on Postgres. */
export function createAiUsageStore(): AiUsageStore {
  const db = getDb()
  const repository = createAiUsageRepository()
  return {
    readWorkspace: (workspaceId, month) => repository.readWorkspace(db, workspaceId, month),
    listWorkspaces: (opts) => repository.listWorkspaces(db, opts),
    addTokens: (input) => repository.addTokens(db, input),
    countRequest: (input) => repository.countRequest(db, input),
    setLimit: (workspaceId, limit, actorId) => repository.setLimit(db, workspaceId, limit, actorId),
  }
}

/** Failures that are somebody's choice or a limit at work: nothing to fix. */
const EXPECTED_FAILURES: ReadonlySet<string> = new Set([
  "AI_BUDGET_EXCEEDED",
  "AI_PROVIDER_CANCELLED",
  "AI_PROVIDER_NOT_CONFIGURED",
])

/** The only place the real reason of an AI failure is kept. */
export const logAiFailure: AiFailureLog = (entry) => {
  const log = EXPECTED_FAILURES.has(entry.code) ? logger.info : logger.error
  log("ai_failure", { ...entry })
}

/** What every AI service needs from the installation. */
export type AiRuntime = {
  /** Null while there is no active connection and no AI_API_KEY. */
  provider: AiProvider | null
  spend: AiSpendGuard
  logFailure: AiFailureLog
  /** The longest one question may take, all its steps together. */
  answerTimeoutMs: number
}

/**
 * Stands in for a connection whose key cannot be opened. Lists keep working,
 * and asking fails the way any refused key does, with the cause for system
 * admins and the log.
 */
function providerWithoutKey(model: string): AiProvider {
  const refuse = () =>
    Promise.reject(
      new AiProviderError("AI_PROVIDER_UNAUTHORIZED", {
        detail:
          "The saved key of the active AI connection cannot be opened, because ENCRYPTION_KEY is not the one it was saved with. Enter the key again under Admin → AI.",
      }),
    )
  return {
    id: OPENAI_COMPATIBLE_AI_PROVIDER_ID,
    defaultModel: model,
    complete: refuse,
    completeWithTools: refuse,
  }
}

export function createAiProvider(config: AiRuntimeConfig): AiProvider {
  if (config.apiKey === null) return providerWithoutKey(config.model)
  return createOpenAiCompatibleAiProvider({
    baseUrl: config.baseUrl,
    apiKey: config.apiKey,
    model: config.model,
    // Required: gateways reject unrecognised clients. See the provider.
    userAgent: config.userAgent,
    timeoutMs: config.timeoutMs,
  })
}

function createAiRuntime(config: AiRuntimeConfig | null): AiRuntime {
  const env = loadEnv()
  return {
    provider: config === null ? null : createAiProvider(config),
    spend: createAiSpendGuard({
      store: createAiUsageStore(),
      defaultMonthlyTokenLimit: env.AI_WORKSPACE_MONTHLY_TOKEN_LIMIT,
    }),
    logFailure: logAiFailure,
    // A slow model that gets longer per call also gets longer per question.
    answerTimeoutMs: Math.max(120_000, env.AI_REQUEST_TIMEOUT_MS * 2),
  }
}

/**
 * Service cache keyed on the config fingerprint: a service is rebuilt only
 * when a system admin switches endpoint, key or model. With none configured
 * the service is built without a provider, so that reading keeps working.
 */
export function createAiServiceResolver<T>(build: (runtime: AiRuntime) => T) {
  let cached: { fingerprint: string; service: T } | null = null
  return async (): Promise<T> => {
    const config = await resolveAiRuntimeConfig()
    const fingerprint = config?.fingerprint ?? "none"
    if (cached?.fingerprint === fingerprint) return cached.service
    const service = build(createAiRuntime(config))
    cached = { fingerprint, service }
    return service
  }
}
