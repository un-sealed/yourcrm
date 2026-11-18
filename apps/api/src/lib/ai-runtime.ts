import { loadEnv } from "@unsealed-crm/config"
import { getDb } from "@unsealed-crm/database"
import { createAiConnectionsRepository } from "@unsealed-crm/database/src/repositories/ai-connections-repository"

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
  apiKey: string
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

/**
 * Service cache keyed on the config fingerprint: a service is rebuilt only
 * when a system admin switches endpoint, key or model. `onMissing` raises the
 * module's own "not configured" error (→ 503).
 */
export function createAiServiceResolver<T>(
  build: (config: AiRuntimeConfig) => T,
  onMissing: () => Error,
) {
  let cached: { fingerprint: string; service: T } | null = null
  return async (): Promise<T> => {
    const config = await resolveAiRuntimeConfig()
    if (config === null) throw onMissing()
    if (cached?.fingerprint === config.fingerprint) return cached.service
    const service = build(config)
    cached = { fingerprint: config.fingerprint, service }
    return service
  }
}
