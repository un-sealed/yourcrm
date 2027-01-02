/**
 * `@unsealed-crm/integrations` — the connector framework's provider SDK.
 *
 * This package answers one question: *what is a provider?* It owns the typed
 * `IntegrationProvider` contract and the registry providers register into.
 * Nothing hardcodes a vendor list.
 *
 * WHERE THE REST OF THE FRAMEWORK LIVES
 * -------------------------------------
 * - connection lifecycle, permissions, events, audit, webhook signature
 *   verification and idempotency  -> `packages/crm/src/integrations/`
 * - tables + AES-256-GCM credential encryption at rest
 *   -> `packages/database/src/{schema,repositories}/integrations*`
 * - HTTP surface (admin routes + the public webhook endpoint)
 *   -> `apps/api/src/routes/modules/integrations.ts`
 * - the providers, next to the module that adds its own verb to the contract
 *   (`sendEmail`, `placeCall`, …) -> for email `packages/crm/src/email/providers/`
 */

export {
  defineIntegrationProvider,
  INTEGRATION_AUTH_KINDS,
  INTEGRATION_CAPABILITIES,
  INTEGRATION_CATEGORIES,
  INTEGRATION_CONNECTION_STATUSES,
  INTEGRATION_CREDENTIAL_KINDS,
  IntegrationProviderError,
  InvalidIntegrationProviderError,
  isIntegrationCapability,
  isIntegrationConnectionStatus,
  isIntegrationCredentialKind,
} from "./provider"
export type {
  IntegrationAuthKind,
  IntegrationCapability,
  IntegrationCategory,
  IntegrationConfigField,
  IntegrationConfigSchema,
  IntegrationConnectInput,
  IntegrationConnectionStatus,
  IntegrationConnectResult,
  IntegrationCredentialKind,
  IntegrationHealthResult,
  IntegrationHmacSignature,
  IntegrationProvider,
  IntegrationProviderContext,
  IntegrationSvixSignature,
  IntegrationWebhookDelivery,
  IntegrationWebhookOutcome,
  IntegrationWebhookSpec,
} from "./provider"

export {
  createIntegrationProviderRegistry,
  DuplicateIntegrationProviderError,
  getIntegrationProviderRegistry,
  registerIntegrationProvider,
  resetIntegrationProviderRegistry,
  UnknownIntegrationProviderError,
} from "./registry"
export type { IntegrationProviderRegistry, IntegrationProviderRegistryOptions } from "./registry"
export { isProductionRuntime } from "./runtime"

/**
 * Bumped from 0 (placeholder) to 1: the provider contract and registry are
 * real. Downstream adapters can pin against this.
 */
export const INTEGRATIONS_BOUNDARY_VERSION = 1 as const
