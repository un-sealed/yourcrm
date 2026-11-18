import type { AuditWriter } from "../ports"

/**
 * AI connection ports. `@unsealed-crm/crm` has no database dependency, so the
 * service talks to the store below; `apps/api` adapts
 * `ai-connections-repository` to it and tests use an in-memory fake.
 *
 * Connections are INSTALLATION-WIDE and system-admin only: the context is
 * the caller and their system role, not a workspace.
 */

export type AiConnectionsServiceContext = {
  actorId: string
  /** `system_admin` or absent. Workspace roles never grant access here. */
  systemRole?: string | null
  correlationId?: string
}

/** A saved connection as the API returns it — the key only as a hint. */
export type AiConnectionRecord = {
  id: string
  name: string
  baseUrl: string
  model: string
  keyHint: string
  isActive: boolean
  lastTestedAt: Date | null
  lastTestOk: boolean | null
  lastTestMessage: string | null
  createdAt: Date
  updatedAt: Date
}

export type AiConnectionWithKey = AiConnectionRecord & { apiKey: string }

export type AiConnectionsStore = {
  list(): Promise<AiConnectionRecord[]>
  findById(id: string): Promise<AiConnectionRecord | null>
  findWithKey(id: string): Promise<AiConnectionWithKey | null>
  create(
    input: { name: string; baseUrl: string; model: string; apiKey: string },
    actorId?: string,
  ): Promise<AiConnectionRecord>
  update(
    id: string,
    patch: {
      name?: string
      baseUrl?: string
      model?: string
      apiKey?: string
      lastTestedAt?: Date | null
      lastTestOk?: boolean | null
      lastTestMessage?: string | null
    },
    actorId?: string,
  ): Promise<AiConnectionRecord | null>
  setActive(id: string | null, actorId?: string): Promise<AiConnectionRecord | null>
  softDelete(id: string, actorId?: string): Promise<void>
}

/** One model an endpoint offers. `free` only when the endpoint says so. */
export type AiModelInfo = {
  id: string
  name: string | null
  free: boolean
}

export type AiEndpoint = { baseUrl: string; apiKey: string }

export type AiPingResult = {
  model: string
  latencyMs: number
  /** First words of the reply (may be empty for reasoning models). */
  reply: string
}

/** Talks to the endpoint itself. Production: `createOpenAiCompatibleProbe`. */
export type AiEndpointProbe = {
  listModels(endpoint: AiEndpoint): Promise<AiModelInfo[]>
  /** Throws with a key-free message when the endpoint or model fails. */
  ping(endpoint: AiEndpoint & { model: string }): Promise<AiPingResult>
}

/** The environment fallback, shown read-only so admins know what "off" means. */
export type AiEnvironmentDefault = {
  configured: boolean
  baseUrl: string
  model: string | null
}

export type AiConnectionsServiceDeps = {
  store: AiConnectionsStore
  probe: AiEndpointProbe
  environment: AiEnvironmentDefault
  /** System audit trail (`system_audit_events`). */
  audit: AuditWriter<{
    actorId?: string
    action: string
    object: string
    recordId?: string
    before?: unknown
    after?: unknown
    correlationId?: string
  }>
  now?: () => Date
}

export type AiConnectionsOverview = {
  connections: AiConnectionRecord[]
  activeId: string | null
  environment: AiEnvironmentDefault
}
