/**
 * Integration domain event names.
 *
 * `@unsealed-crm/events` has no integration group yet. Every other domain's
 * constants live in `packages/events/src/envelope.ts` (`CrmEvents`,
 * `CommunicationEvents`, …), so these are declared here ONCE and imported
 * everywhere in this module — no literals anywhere.
 *
 * To resolve it, move this object verbatim into `packages/events/src/envelope.ts`
 * as `IntegrationEvents`, add it to the barrel, then reduce this file to
 *
 * ```ts
 * export { IntegrationEvents } from "@unsealed-crm/events"
 * ```
 *
 * The names below are the ones spec 31 §9 asks for. `sync.started` /
 * `sync.failed` are deliberately absent: P0 has no sync engine, and an
 * unused constant is worse than an honest gap — the sync module adds them
 * when it adds the jobs.
 */
export const IntegrationEvents = {
  Connected: "integration.connected",
  Disconnected: "integration.disconnected",
  Reconnected: "integration.reconnected",
  HealthChecked: "integration.health_checked",
  Errored: "integration.error",
  WebhookReceived: "integration.webhook_received",
} as const

export type IntegrationEventName = (typeof IntegrationEvents)[keyof typeof IntegrationEvents]
