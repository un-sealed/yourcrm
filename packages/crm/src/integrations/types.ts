import type {
  IntegrationAuthKind,
  IntegrationConfigSchema,
  IntegrationConnectInput,
  IntegrationConnectionStatus,
  IntegrationConnectResult,
  IntegrationCredentialKind,
  IntegrationHealthResult,
  IntegrationProvider,
  IntegrationProviderContext,
  IntegrationWebhookDelivery,
  IntegrationWebhookOutcome,
  IntegrationWebhookSpec,
} from "@unsealed-crm/integrations"
import type { ServiceContext } from "../index"
import type { AuditWriter, EventEmitter } from "../ports"

/**
 * Integrations framework ports (spec 31-integrations, P0).
 *
 * The provider contract itself belongs to `@unsealed-crm/integrations`; the
 * aliases below are the names this package uses for it.
 *
 * Everything else here is a store port: `@unsealed-crm/crm` has no database
 * dependency, so the service talks to the structural stores below. `apps/api`
 * adapts `@unsealed-crm/database/src/repositories/integrations-repository` to
 * them; tests satisfy them with in-memory fakes.
 */

/* ------------------------------ provider ------------------------------ */

export type IntegrationConfigSchemaPort = IntegrationConfigSchema
export type IntegrationConnectionStatusValue = IntegrationConnectionStatus
export type IntegrationAuthKindValue = IntegrationAuthKind
export type IntegrationCredentialKindValue = IntegrationCredentialKind
export type IntegrationProviderRuntimeContext = IntegrationProviderContext
export type IntegrationConnectHookInput = IntegrationConnectInput
export type IntegrationConnectHookResult = IntegrationConnectResult
export type IntegrationHealthHookResult = IntegrationHealthResult
export type IntegrationWebhookDeliveryInput = IntegrationWebhookDelivery
export type IntegrationWebhookHandlerResult = IntegrationWebhookOutcome
export type IntegrationWebhookSpecPort = IntegrationWebhookSpec
export type IntegrationProviderPort = IntegrationProvider

/**
 * Read side of the connector registry. `IntegrationProviderRegistry` from
 * `@unsealed-crm/integrations` satisfies it, so a composition root can pass
 * the registry straight in.
 */
export type IntegrationProviderCatalogPort = {
  get(providerId: string): IntegrationProviderPort | null
  list(): IntegrationProviderPort[]
}

/** Wrap a fixed provider list as a catalogue (tests, static wiring). */
export function createIntegrationProviderCatalog(
  providers: readonly IntegrationProviderPort[],
): IntegrationProviderCatalogPort {
  const byId = new Map(providers.map((provider) => [provider.id, provider]))
  return {
    get: (providerId) => byId.get(providerId) ?? null,
    list: () =>
      [...byId.values()].sort((a, b) =>
        a.displayName.localeCompare(b.displayName, "en", { sensitivity: "base" }),
      ),
  }
}

/* ------------------------------- stores ------------------------------- */

/** Pass-through record: inputs are zod-validated, outputs flow to envelopes. */
export type IntegrationConnectionRecord = Record<string, unknown> & {
  id: string
  workspaceId: string
  providerId: string
  displayName: string
  status: string
}

/** Credential facts that are safe to serialise. Never carries a secret. */
export type IntegrationCredentialMetadataRecord = Record<string, unknown> & {
  id: string
  connectionId: string
  kind: string
  hint: string | null
}

export type IntegrationWebhookEventRecord = Record<string, unknown> & {
  id: string
  connectionId: string
  providerEventId: string
  status: string
}

export type IntegrationConnectionListQuery = {
  limit?: number
  cursor?: string
  order?: "asc" | "desc"
  providerId?: string
  status?: IntegrationConnectionStatusValue
}

export type IntegrationConnectionListResult = {
  data: IntegrationConnectionRecord[]
  pagination: { nextCursor: string | null; limit: number }
}

export type IntegrationConnectionStore = {
  list(
    workspaceId: string,
    query: IntegrationConnectionListQuery,
  ): Promise<IntegrationConnectionListResult>
  findById(workspaceId: string, id: string): Promise<IntegrationConnectionRecord | null>
  /**
   * Resolve a connection with no session in hand — the inbound webhook path.
   * The workspace on the returned row scopes everything downstream.
   */
  findForWebhook(connectionId: string): Promise<IntegrationConnectionRecord | null>
  create(
    workspaceId: string,
    input: Record<string, unknown>,
    actorId?: string,
  ): Promise<IntegrationConnectionRecord>
  update(
    workspaceId: string,
    id: string,
    patch: Record<string, unknown>,
    actorId?: string,
  ): Promise<IntegrationConnectionRecord | null>
  softDelete(workspaceId: string, id: string, actorId?: string): Promise<void>
}

export type IntegrationCredentialStore = {
  /** Seals `secret` at rest. Returns metadata only. */
  put(
    workspaceId: string,
    input: {
      connectionId: string
      kind: IntegrationCredentialKindValue
      secret: string
      /** Kept readable next to the sealed secret. Left out, it is the masked secret. */
      hint?: string
      scopes?: readonly string[]
      expiresAt?: Date | null
    },
    actorId?: string,
  ): Promise<IntegrationCredentialMetadataRecord>
  listMetadata(
    workspaceId: string,
    connectionId: string,
  ): Promise<IntegrationCredentialMetadataRecord[]>
  /** The only path to plaintext. Hand it to a provider hook, nowhere else. */
  readSecret(
    workspaceId: string,
    connectionId: string,
    kind: IntegrationCredentialKindValue,
  ): Promise<string | null>
  delete(
    workspaceId: string,
    connectionId: string,
    kind: IntegrationCredentialKindValue,
  ): Promise<void>
  deleteAll(workspaceId: string, connectionId: string): Promise<void>
}

export type IntegrationWebhookStore = {
  /** Idempotency probe on the provider event id. */
  find(
    workspaceId: string,
    connectionId: string,
    providerEventId: string,
  ): Promise<IntegrationWebhookEventRecord | null>
  record(
    workspaceId: string,
    input: {
      connectionId: string
      providerId: string
      providerEventId: string
      eventType?: string | null
      payload?: unknown
    },
  ): Promise<IntegrationWebhookEventRecord>
  mark(
    workspaceId: string,
    id: string,
    status: "received" | "processed" | "ignored" | "failed",
    patch?: { eventType?: string | null; error?: string | null },
  ): Promise<void>
  list(
    workspaceId: string,
    connectionId: string,
    limit?: number,
  ): Promise<IntegrationWebhookEventRecord[]>
}

/** Structural mirror of `WriteAuditInput` (no database import here). */
export type IntegrationAuditInput = {
  workspaceId: string
  actorId?: string | null
  action: string
  object: string
  recordId?: string | null
  before?: unknown
  after?: unknown
  correlationId?: string | null
  source?: "user" | "automation" | "ai" | "integration" | "mcp"
}

export type IntegrationsServiceContext = ServiceContext

export type IntegrationsServiceDeps = {
  store: IntegrationConnectionStore
  credentials: IntegrationCredentialStore
  webhooks: IntegrationWebhookStore
  providers: IntegrationProviderCatalogPort
  audit: AuditWriter<IntegrationAuditInput>
  events?: EventEmitter
  /** Injectable clock — hermetic tests assert exact timestamps. */
  now?: () => Date
}
