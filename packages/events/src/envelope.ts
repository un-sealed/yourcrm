import { z } from "zod"

/**
 * Canonical event envelope (specs 01-architecture + EVENTS-AND-INTEGRATIONS).
 * Every producer includes workspace + actor; never includes secrets.
 * Consumers must be idempotent.
 */
export const eventEnvelopeSchema = z.object({
  eventId: z.string(),
  event: z.string(),
  timestamp: z.string(),
  workspaceId: z.string(),
  actorId: z.string().optional(),
  actorType: z.enum(["user", "automation", "ai", "integration", "mcp", "system"]).default("user"),
  entityType: z.string().optional(),
  entityId: z.string().optional(),
  before: z.unknown().optional(),
  after: z.unknown().optional(),
  correlationId: z.string().optional(),
  schemaVersion: z.number().int().default(1),
  /**
   * Fields of `before` and `after` that were shortened because the event was
   * too large (see `trim.ts`), such as `after.bodyHtml`. Missing when nothing
   * was. The full record is always in the API.
   */
  trimmed: z.array(z.string()).optional(),
})

export type DomainEvent = z.infer<typeof eventEnvelopeSchema>

export function createEvent(input: {
  event: string
  workspaceId: string
  actorId?: string
  actorType?: DomainEvent["actorType"]
  entityType?: string
  entityId?: string
  before?: unknown
  after?: unknown
  correlationId?: string
}): DomainEvent {
  return {
    // Everything that must happen once per event is keyed on this id, so two
    // events must never share one.
    eventId: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    schemaVersion: 1,
    actorType: "user",
    ...input,
  }
}

// Event name constants grouped by domain (EVENTS-AND-INTEGRATIONS.md).
export const CrmEvents = {
  PersonCreated: "person.created",
  PersonUpdated: "person.updated",
  CompanyCreated: "company.created",
  CompanyUpdated: "company.updated",
  LeadCreated: "lead.created",
  LeadUpdated: "lead.updated",
  LeadQualified: "lead.qualified",
  LeadConverted: "lead.converted",
  DealCreated: "deal.created",
  DealUpdated: "deal.updated",
  DealStageChanged: "deal.stage_changed",
  DealWon: "deal.won",
  DealLost: "deal.lost",
  ActivityCreated: "activity.created",
  ActivityUpdated: "activity.updated",
  ActivityCompleted: "activity.completed",
  ActivityDeleted: "activity.deleted",
  TaskCreated: "task.created",
  TaskUpdated: "task.updated",
  TaskCompleted: "task.completed",
  TaskDeleted: "task.deleted",
  PersonDeleted: "person.deleted",
  CompanyDeleted: "company.deleted",
  LeadDeleted: "lead.deleted",
  DealDeleted: "deal.deleted",
} as const

export const CommunicationEvents = {
  EmailReceived: "email.received",
  EmailSent: "email.sent",
  EmailBounced: "email.bounced",
  /** The recipient marked an email as spam. Nobody should write to them again. */
  EmailComplained: "email.complained",
  EmailThreadLinked: "email.thread_linked",
  MessageReceived: "message.received",
  MessageSent: "message.sent",
  CallCompleted: "call.completed",
  CallRecordingReady: "call.recording_ready",
} as const

export const AutomationEvents = {
  RunStarted: "workflow.run_started",
  StepFailed: "workflow.step_failed",
  Completed: "workflow.completed",
} as const

export const AiEvents = {
  ToolCalled: "ai.tool_called",
  ActionRequested: "ai.action_requested",
  ActionApproved: "ai.action_approved",
  ActionReverted: "ai.action_reverted",
  ChatStarted: "ai.chat_started",
  WriteApproved: "ai.write_approved",
  WriteCompleted: "ai.write_completed",
  ActionRejected: "ai.action_rejected",
  ActionApplied: "ai.action_applied",
  PolicyChanged: "ai.policy_changed",
  KillSwitchEnabled: "ai.kill_switch_enabled",
  AgentCompleted: "agent.completed",
} as const

export const PipelineEvents = {
  PipelineCreated: "pipeline.created",
  PipelineUpdated: "pipeline.updated",
  PipelineStageReordered: "pipeline.stage_reordered",
} as const

export const ProductEvents = {
  ProductCreated: "product.created",
  ProductUpdated: "product.updated",
  ProductArchived: "product.archived",
} as const

export const FormEvents = {
  FormCreated: "form.created",
  FormUpdated: "form.updated",
  FormSubmitted: "form.submitted",
} as const

export const FileEvents = {
  FileUploaded: "file.uploaded",
  FileDeleted: "file.deleted",
} as const

export const TransferEvents = {
  ImportStarted: "import.started",
  ImportCompleted: "import.completed",
  ExportCompleted: "export.completed",
} as const

export const QuoteEvents = {
  Created: "quote.created",
  Updated: "quote.updated",
  Sent: "quote.sent",
  Accepted: "quote.accepted",
  Rejected: "quote.rejected",
} as const

export const InvoiceEvents = {
  Created: "invoice.created",
  Updated: "invoice.updated",
  Sent: "invoice.sent",
  Paid: "invoice.paid",
  PaymentRecorded: "payment.recorded",
} as const

export const CalendarEvents = {
  EventCreated: "calendar.event_created",
  EventUpdated: "calendar.event_updated",
  EventDeleted: "calendar.event_deleted",
} as const

export const ReportEvents = {
  Created: "report.created",
  Updated: "report.updated",
  Run: "report.run",
} as const

export const DashboardEvents = {
  Created: "dashboard.created",
  Updated: "dashboard.updated",
} as const

export const IntegrationEvents = {
  Connected: "integration.connected",
  Disconnected: "integration.disconnected",
  Reconnected: "integration.reconnected",
  HealthChecked: "integration.health_checked",
  Errored: "integration.error",
  WebhookReceived: "integration.webhook_received",
} as const

export const CustomObjectEvents = {
  ObjectCreated: "custom_object.created",
  ObjectUpdated: "custom_object.updated",
  ObjectDeleted: "custom_object.deleted",
  FieldCreated: "custom_field.created",
  FieldUpdated: "custom_field.updated",
  FieldDeleted: "custom_field.deleted",
  SchemaUpdated: "schema.updated",
  RecordCreated: "custom_record.created",
  RecordUpdated: "custom_record.updated",
  RecordDeleted: "custom_record.deleted",
} as const

export const ConversationEvents = {
  Assigned: "conversation.assigned",
  Unassigned: "conversation.unassigned",
  Read: "conversation.read",
  Archived: "conversation.archived",
} as const

// Notifications module (spec 43-notifications, P0). `Delivered` / `Failed`
// are reserved for the future email/push/SMS delivery worker (see
// `packages/crm/src/notifications/types.ts` `NotificationDeliveryPort`) —
// P0 never emits them, only `Created`, `Read`, `AllRead`, `Deleted` and
// `PreferencesUpdated`.
export const NotificationEvents = {
  Created: "notification.created",
  Read: "notification.read",
  AllRead: "notification.all_read",
  Deleted: "notification.deleted",
  PreferencesUpdated: "notification.preferences_updated",
  Delivered: "notification.delivered",
  Failed: "notification.failed",
} as const

export const MarketplaceEvents = {
  AppRegistered: "app.registered",
  AppInstalled: "app.installed",
  AppUninstalled: "app.uninstalled",
  ScopesGranted: "app.scopes_granted",
  AppScopeDenied: "app.scope_denied",
  AppError: "app.error",
} as const

export const SupportEvents = {
  TicketCreated: "ticket.created",
  TicketUpdated: "ticket.updated",
  TicketAssigned: "ticket.assigned",
  TicketEscalated: "ticket.escalated",
  TicketResolved: "ticket.resolved",
  TicketClosed: "ticket.closed",
  TicketCommented: "ticket.commented",
  TicketDeleted: "ticket.deleted",
} as const

export const KnowledgeBaseEvents = {
  ArticleCreated: "article.created",
  ArticleUpdated: "article.updated",
  ArticlePublished: "article.published",
  ArticleArchived: "article.archived",
  ArticleDeleted: "article.deleted",
} as const

export const SequenceEvents = {
  Enrolled: "sequence.enrolled",
  StepExecuted: "sequence.step_executed",
  Stopped: "sequence.stopped",
  Replied: "sequence.replied",
} as const

export const SecurityEvents = {
  SettingChanged: "security.setting_changed",
  UserInvited: "user.invited",
  InviteRevoked: "user.invite_revoked",
  RoleUpdated: "role.updated",
  MemberActivated: "user.activated",
  MemberDeactivated: "user.deactivated",
  DataRequestCreated: "compliance.data_request_created",
} as const

export const TeamEvents = {
  Created: "team.created",
  Updated: "team.updated",
  MemberAdded: "team.member_added",
  MemberRemoved: "team.member_removed",
  Deleted: "team.deleted",
} as const

export const PortalEvents = {
  Login: "portal.login",
  MagicLinkRequested: "portal.magic_link_requested",
  TicketCreated: "portal.ticket_created",
  QuoteAccepted: "portal.quote_accepted",
} as const

export const OnboardingEvents = {
  Started: "onboarding.started",
  StepCompleted: "onboarding.step_completed",
  Completed: "onboarding.completed",
} as const

export const MarketingEvents = {
  CampaignCreated: "campaign.created",
  CampaignSent: "campaign.sent",
  Unsubscribed: "marketing.unsubscribed",
} as const

export const CustomerSuccessEvents = {
  AccountCreated: "cs_account.created",
  HealthScored: "cs_account.health_scored",
} as const

export const BookingEvents = {
  LinkCreated: "booking_link.created",
  Booked: "booking.created",
  Cancelled: "booking.cancelled",
} as const

export const WebhookEvents = {
  SubscriptionCreated: "webhook.subscription_created",
  DeliverySucceeded: "webhook.delivery_succeeded",
  DeliveryFailed: "webhook.delivery_failed",
  DeliveryDeadLettered: "webhook.delivery_dead_lettered",
  ApiKeyCreated: "api_key.created",
} as const

/**
 * Names that were offered once, or that a specification asks for, although
 * nothing in the product can cause them today. They belong to no group above,
 * so no list derived from the groups offers them and no service emits one by
 * mistake. Workflows and webhook subscriptions saved with such a name stay
 * readable and are shown as not available.
 *
 * When the feature behind a name arrives, move the name into its group and
 * emit it: the event catalogue test fails until both are done.
 */
export const UnavailableEvents = {
  /** Two people cannot be merged yet. */
  PersonMerged: "person.merged",
  /** A product is archived, never deleted: see `ProductEvents.ProductArchived`. */
  ProductDeleted: "product.deleted",
  /** Both need a connected phone provider. A call entered by hand is already over. */
  CallStarted: "call.started",
  CallAnswered: "call.answered",
  /** No outside calendar can be connected. */
  CalendarEventSynced: "calendar.event_synced",
  /** The inbox archives a conversation, it has no closed state. */
  ConversationClosed: "conversation.closed",
  /** Needs a daily check that remembers which renewals it has announced. */
  RenewalUpcoming: "cs_account.renewal_upcoming",
  /** Searches and commands are not recorded, on purpose: they say what a person looks for. */
  SearchExecuted: "search.executed",
  CommandExecuted: "command.executed",
} as const
