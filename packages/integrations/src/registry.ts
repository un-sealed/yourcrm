import type { IntegrationCapability, IntegrationProvider } from "./provider"
import { isProductionRuntime } from "./runtime"

/**
 * Connector registry: the list of providers this deployment knows about.
 *
 * Providers register themselves — nothing here (or anywhere else in the
 * framework) hardcodes a vendor list. The composition root of a module
 * registers what it offers at import time, for email
 * `apps/api/src/routes/modules/email.ts`, and the catalogue endpoint picks it
 * up.
 *
 * The registry object satisfies `IntegrationProviderCatalogPort` in
 * `@unsealed-crm/crm/src/integrations`, so it is wired straight into the domain
 * service.
 */

export class UnknownIntegrationProviderError extends Error {
  readonly code = "NOT_FOUND"
  constructor(readonly providerId: string) {
    super(`integration provider "${providerId}" is not registered`)
    this.name = "UnknownIntegrationProviderError"
  }
}

export class DuplicateIntegrationProviderError extends Error {
  readonly code = "CONFLICT"
  constructor(readonly providerId: string) {
    super(`integration provider "${providerId}" is already registered`)
    this.name = "DuplicateIntegrationProviderError"
  }
}

export type IntegrationProviderRegistry = {
  /**
   * Add a provider. Throws on a duplicate id (use `replace` to overwrite).
   * Returns false when it was left out because it is simulated.
   */
  register(provider: IntegrationProvider): boolean
  /** Add or overwrite a provider — for tests and hot reload. */
  replace(provider: IntegrationProvider): boolean
  unregister(providerId: string): boolean
  has(providerId: string): boolean
  /** Null when unregistered — the catalogue port shape. */
  get(providerId: string): IntegrationProvider | null
  /** Throws `UnknownIntegrationProviderError` when unregistered. */
  require(providerId: string): IntegrationProvider
  /** Every registered provider, sorted by display name. */
  list(): IntegrationProvider[]
  /** Providers declaring a capability — how downstream modules select one. */
  byCapability(capability: IntegrationCapability): IntegrationProvider[]
  clear(): void
}

export type IntegrationProviderRegistryOptions = {
  /** Default true. False leaves out every provider marked `simulated`. */
  allowSimulated?: boolean
}

export function createIntegrationProviderRegistry(
  seed: readonly IntegrationProvider[] = [],
  options: IntegrationProviderRegistryOptions = {},
): IntegrationProviderRegistry {
  const providers = new Map<string, IntegrationProvider>()
  const allowSimulated = options.allowSimulated ?? true

  const registry: IntegrationProviderRegistry = {
    register(provider) {
      if (providers.has(provider.id)) throw new DuplicateIntegrationProviderError(provider.id)
      return registry.replace(provider)
    },
    replace(provider) {
      if (provider.simulated && !allowSimulated) return false
      providers.set(provider.id, provider)
      return true
    },
    unregister: (providerId) => providers.delete(providerId),
    has: (providerId) => providers.has(providerId),
    get: (providerId) => providers.get(providerId) ?? null,
    require(providerId) {
      const found = providers.get(providerId)
      if (!found) throw new UnknownIntegrationProviderError(providerId)
      return found
    },
    list: () =>
      [...providers.values()].sort((a, b) =>
        a.displayName.localeCompare(b.displayName, "en", { sensitivity: "base" }),
      ),
    byCapability: (capability) =>
      registry.list().filter((provider) => provider.capabilities.includes(capability)),
    clear: () => providers.clear(),
  }

  for (const provider of seed) registry.register(provider)
  return registry
}

let defaultRegistry: IntegrationProviderRegistry | null = null

/**
 * Process-wide registry adapter modules register into at import time.
 *
 * The rule that production has no simulated providers is enforced here and
 * nowhere else. Without one a send finds no provider and fails with a clear
 * message, where the simulated one would have reported success.
 */
export function getIntegrationProviderRegistry(): IntegrationProviderRegistry {
  return (defaultRegistry ??= createIntegrationProviderRegistry([], {
    // Asked here and not taken from `loadEnv()`: modules register while they
    // are imported, before an app has validated its environment.
    allowSimulated: !isProductionRuntime(),
  }))
}

/** Sugar for `getIntegrationProviderRegistry().register(provider)`. */
export function registerIntegrationProvider(provider: IntegrationProvider): boolean {
  return getIntegrationProviderRegistry().register(provider)
}

/** Test helper: drop every provider registered in the default registry. */
export function resetIntegrationProviderRegistry(): void {
  defaultRegistry = null
}
