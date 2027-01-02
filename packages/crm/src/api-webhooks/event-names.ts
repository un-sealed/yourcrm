import {
  AiEvents,
  AutomationEvents,
  BookingEvents,
  CalendarEvents,
  CommunicationEvents,
  ConversationEvents,
  CrmEvents,
  CustomerSuccessEvents,
  CustomObjectEvents,
  DashboardEvents,
  FileEvents,
  FormEvents,
  IntegrationEvents,
  InvoiceEvents,
  KnowledgeBaseEvents,
  PipelineEvents,
  PortalEvents,
  ProductEvents,
  QuoteEvents,
  ReportEvents,
  SecurityEvents,
  SupportEvents,
  TeamEvents,
  TransferEvents,
  WebhookEvents,
} from "@unsealed-crm/events"
import { describeEventName } from "../automation/triggers"

/**
 * The names a webhook subscription may ask for.
 *
 * Derived from the constant groups of `@unsealed-crm/events`, never listed by
 * hand, so an event is on offer the moment its group has it. What is on
 * offer has to happen: `packages/crm/src/event-catalogue.test.ts` drives the
 * services and fails for every offered name that none of them emits.
 */

/** What this module itself announces. Never on offer, see below. */
export { WebhookEvents }

export type WebhookEventName = (typeof WebhookEvents)[keyof typeof WebhookEvents]

/**
 * The groups with a name or two that nothing emits yet. They are offered name
 * by name, so that nobody subscribes to silence. Add a name here in the
 * change that emits it.
 */
const PARTLY_EMITTED = {
  AiEvents: [
    AiEvents.ToolCalled,
    AiEvents.ActionRequested,
    AiEvents.ActionApproved,
    AiEvents.ActionReverted,
    AiEvents.AgentCompleted,
  ],
  PortalEvents: [PortalEvents.MagicLinkRequested, PortalEvents.Login],
}

/**
 * Every group on offer. Left out on purpose: notifications, marketplace and
 * onboarding events, which are about the product itself and not about the
 * customer's data.
 *
 * `WebhookEvents` is deliberately NOT in this list. A subscription that
 * could subscribe to `webhook.delivery_failed` would enqueue a delivery for
 * every failed delivery — including its own — and that feedback loop is
 * unbounded. The dispatcher refuses those names a second time at run time
 * (`isSubscribableEventName`), so neither a stale row nor a hand-written
 * SQL insert can start one.
 */
const EVENT_GROUPS = [
  PARTLY_EMITTED.AiEvents,
  PARTLY_EMITTED.PortalEvents,
  AutomationEvents,
  BookingEvents,
  CalendarEvents,
  CommunicationEvents,
  ConversationEvents,
  CrmEvents,
  CustomerSuccessEvents,
  CustomObjectEvents,
  DashboardEvents,
  FileEvents,
  FormEvents,
  IntegrationEvents,
  InvoiceEvents,
  KnowledgeBaseEvents,
  PipelineEvents,
  ProductEvents,
  QuoteEvents,
  ReportEvents,
  SecurityEvents,
  SupportEvents,
  TeamEvents,
  TransferEvents,
] as const satisfies readonly (Readonly<Record<string, string>> | readonly string[])[]

const PRODUCED_NAMES = new Set<string>(Object.values(WebhookEvents))

/** Sorted, de-duplicated catalogue of subscribable event names. */
export const SUBSCRIBABLE_EVENT_NAMES: readonly string[] = [
  ...new Set(EVENT_GROUPS.flatMap((group) => Object.values(group))),
]
  .filter((name) => !PRODUCED_NAMES.has(name))
  .sort()

const SUBSCRIBABLE = new Set(SUBSCRIBABLE_EVENT_NAMES)

export function isSubscribableEventName(value: unknown): value is string {
  return typeof value === "string" && SUBSCRIBABLE.has(value)
}

/**
 * Catalogue entry for the UI's event picker: the name as it arrives in the
 * payload, what it means in plain words, and its domain prefix, so the page
 * can group without re-deriving the taxonomy.
 */
export type SubscribableEventDescriptor = {
  name: string
  label: string
  domain: string
}

export function listSubscribableEvents(): SubscribableEventDescriptor[] {
  return SUBSCRIBABLE_EVENT_NAMES.map((name) => ({
    name,
    label: describeEventName(name),
    domain: name.split(".")[0] ?? name,
  }))
}
