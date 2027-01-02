import { CommunicationEvents, ProductEvents, UnavailableEvents } from "@unsealed-crm/events"
import { ACTIVITY_STATUSES, ACTIVITY_SUBJECT_TYPES, ACTIVITY_TYPES } from "../activities/service"
import { BOOKING_STATUSES } from "../booking-links/schemas"
import { CALENDAR_EVENT_STATUSES } from "../calendar/schemas"
import { logCallSchema } from "../calling/schemas"
import { CALL_STATUSES } from "../calling/status"
import { companyQuerySchema } from "../companies/schemas"
import { dealStageSchema } from "../deals/service"
import { emailThreadStatusSchema } from "../email/schemas"
import { formStatusSchema } from "../forms/service"
import { invoiceQuerySchema, recordPaymentSchema } from "../invoices/schemas"
import { KB_ARTICLE_STATUSES } from "../knowledge-base/types"
import { leadSourceSchema, leadStatusSchema } from "../leads/types"
import { personQuerySchema } from "../people/schemas"
import { quoteQuerySchema } from "../quotes/schemas"
import {
  SUPPORT_TICKET_CHANNEL_VALUES,
  SUPPORT_TICKET_PRIORITY_VALUES,
  SUPPORT_TICKET_STATUS_VALUES,
} from "../support/schemas"
import { taskQuerySchema } from "../tasks/service"
import {
  isWorkflowTriggerEvent,
  WORKFLOW_ACTION_TYPES,
  WORKFLOW_MAX_ACTIONS,
  WORKFLOW_MAX_CASCADE_DEPTH,
  WORKFLOW_TRIGGER_EVENTS,
  type WorkflowActionType,
  type WorkflowCatalogue,
  type WorkflowTriggerDescriptor,
  type WorkflowTriggerField,
} from "./schemas"

/**
 * What the builder says about each trigger: its name in plain words, the fields
 * a condition or a `{{placeholder}}` can use, and the actions that can work.
 *
 * The fields are what the event really carries, not what the table has.
 * `../event-catalogue.test.ts` compares both with events from the services.
 */

/** Records whose fields a workflow may write. Same list as `WORKFLOW_TARGET_OBJECTS`. */
export const WORKFLOW_WRITABLE_RECORDS: readonly string[] = [
  "person",
  "company",
  "lead",
  "deal",
  "task",
]

const text = (name: string, label: string): WorkflowTriggerField => ({ name, label, type: "text" })
const number = (name: string, label: string): WorkflowTriggerField => ({
  name,
  label,
  type: "number",
})
const date = (name: string, label: string): WorkflowTriggerField => ({ name, label, type: "date" })
/** The id of somebody in the workspace, or of another record. Nobody can type one. */
const user = (name: string, label: string): WorkflowTriggerField => ({ name, label, type: "user" })
const record = (name: string, label: string): WorkflowTriggerField => ({
  name,
  label,
  type: "record",
})
const choice = (name: string, label: string, values: readonly string[]): WorkflowTriggerField => ({
  name,
  label,
  type: "select",
  options: values.map((value) => ({ value, label: VALUE_LABELS[value] ?? sentence(value) })),
})
/** The values a field accepts, from the schema that checks it. */
const valuesOf = (field: { unwrap(): { options: string[] } }): string[] => field.unwrap().options
const yesNo = (name: string, label: string): WorkflowTriggerField => ({
  name,
  label,
  type: "select",
  options: [
    { value: "true", label: "Yes" },
    { value: "false", label: "No" },
  ],
})

/** Values that are a name or an abbreviation. */
const VALUE_LABELS: Readonly<Record<string, string>> = {
  indiamart: "IndiaMART",
  tradeindia: "TradeIndia",
  upi: "UPI",
  whatsapp: "WhatsApp",
}

const OWNER = user("ownerId", "Owner")
const STATUS = text("status", "Status")
const NOTES = text("notes", "Notes")
const DESCRIPTION = text("description", "Description")
const DIRECTION = choice("direction", "Direction", logCallSchema.shape.direction.options)
const LINKS = [
  record("personId", "Person"),
  record("companyId", "Company"),
  record("dealId", "Deal"),
]

type TriggerRecord = {
  /** What `entityType` says on the event, which is not always the prefix of its name. */
  entityType: string
  fields: readonly WorkflowTriggerField[]
}

/** By the first part of the event name. */
const RECORDS: Readonly<Record<string, TriggerRecord>> = {
  person: {
    entityType: "person",
    fields: [
      text("firstName", "First name"),
      text("lastName", "Last name"),
      text("title", "Job title"),
      choice("status", "Status", valuesOf(personQuerySchema.shape.status)),
      OWNER,
      record("companyId", "Company"),
      NOTES,
    ],
  },
  company: {
    entityType: "company",
    fields: [
      text("name", "Name"),
      text("domain", "Domain"),
      text("website", "Website"),
      text("industry", "Industry"),
      text("size", "Size"),
      choice("status", "Status", valuesOf(companyQuerySchema.shape.status)),
      OWNER,
      DESCRIPTION,
    ],
  },
  lead: {
    entityType: "lead",
    fields: [
      text("firstName", "First name"),
      text("lastName", "Last name"),
      text("email", "Email"),
      text("phone", "Phone"),
      text("companyName", "Company name"),
      text("title", "Job title"),
      choice("source", "Source", leadSourceSchema.options),
      choice("status", "Status", leadStatusSchema.options),
      number("score", "Score"),
      OWNER,
      NOTES,
    ],
  },
  deal: {
    entityType: "deal",
    fields: [
      text("name", "Name"),
      number("amount", "Amount"),
      text("currency", "Currency"),
      choice("stage", "Stage", dealStageSchema.options),
      number("probability", "Probability"),
      date("expectedCloseDate", "Expected close date"),
      text("closeReason", "Close reason"),
      OWNER,
      record("personId", "Person"),
      record("companyId", "Company"),
      NOTES,
    ],
  },
  activity: {
    entityType: "activity",
    fields: [
      text("title", "Title"),
      choice("type", "Type", ACTIVITY_TYPES),
      text("body", "Text"),
      choice("status", "Status", ACTIVITY_STATUSES),
      date("dueAt", "Due"),
      OWNER,
      choice("subjectType", "About which kind of record", ACTIVITY_SUBJECT_TYPES),
    ],
  },
  task: {
    entityType: "task",
    fields: [
      text("title", "Title"),
      DESCRIPTION,
      choice("status", "Status", valuesOf(taskQuerySchema.shape.status)),
      choice("priority", "Priority", valuesOf(taskQuerySchema.shape.priority)),
      date("dueDate", "Due date"),
      user("assigneeId", "Assignee"),
      OWNER,
      ...LINKS,
    ],
  },
  pipeline: { entityType: "pipeline", fields: [] },
  product: {
    entityType: "product",
    fields: [
      text("sku", "SKU"),
      text("name", "Name"),
      DESCRIPTION,
      yesNo("isActive", "Active"),
      OWNER,
    ],
  },
  form: {
    entityType: "form",
    fields: [
      text("name", "Name"),
      choice("status", "Status", formStatusSchema.options),
      DESCRIPTION,
      OWNER,
    ],
  },
  file: {
    entityType: "file",
    fields: [
      text("fileName", "File name"),
      text("mimeType", "File type"),
      number("sizeBytes", "Size in bytes"),
      text("subjectType", "Attached to which kind of record"),
      DESCRIPTION,
      OWNER,
    ],
  },
  quote: {
    entityType: "quote",
    fields: [
      text("number", "Number"),
      choice("status", "Status", valuesOf(quoteQuerySchema.shape.status)),
      text("currency", "Currency"),
      date("expiresAt", "Expires"),
      NOTES,
      OWNER,
      ...LINKS,
    ],
  },
  invoice: {
    entityType: "invoice",
    fields: [
      text("number", "Number"),
      choice("status", "Status", valuesOf(invoiceQuerySchema.shape.status)),
      text("currency", "Currency"),
      date("issueDate", "Issue date"),
      date("dueDate", "Due date"),
      NOTES,
      OWNER,
      record("personId", "Person"),
      record("companyId", "Company"),
    ],
  },
  payment: {
    entityType: "payment",
    fields: [
      number("amountCents", "Amount in cents"),
      text("currency", "Currency"),
      choice("method", "Method", valuesOf(recordPaymentSchema.shape.method)),
      text("reference", "Reference"),
      NOTES,
    ],
  },
  calendar: {
    entityType: "calendar_event",
    fields: [
      text("title", "Title"),
      DESCRIPTION,
      text("location", "Location"),
      date("startAt", "Start"),
      date("endAt", "End"),
      yesNo("allDay", "All day"),
      choice("status", "Status", CALENDAR_EVENT_STATUSES),
      OWNER,
      ...LINKS,
    ],
  },
  email: {
    entityType: "email_message",
    fields: [text("subject", "Subject"), DIRECTION, STATUS],
  },
  message: {
    entityType: "whatsapp_message",
    fields: [text("body", "Text"), text("kind", "Kind"), DIRECTION, STATUS],
  },
  call: {
    entityType: "call",
    fields: [
      DIRECTION,
      choice("status", "Status", CALL_STATUSES),
      text("fromNumber", "From number"),
      text("toNumber", "To number"),
      number("durationSeconds", "Duration in seconds"),
      text("disposition", "Outcome"),
      NOTES,
      OWNER,
      ...LINKS,
    ],
  },
  ticket: {
    entityType: "ticket",
    fields: [
      text("subject", "Subject"),
      DESCRIPTION,
      choice("status", "Status", SUPPORT_TICKET_STATUS_VALUES),
      choice("priority", "Priority", SUPPORT_TICKET_PRIORITY_VALUES),
      choice("channel", "Channel", SUPPORT_TICKET_CHANNEL_VALUES),
      user("assigneeId", "Assignee"),
      record("requesterId", "Requester"),
    ],
  },
  booking: {
    entityType: "booking",
    fields: [
      text("title", "Booking page"),
      text("inviteeName", "Visitor name"),
      text("inviteeEmail", "Visitor email"),
      text("inviteeTimezone", "Visitor time zone"),
      date("startsAt", "Start"),
      date("endsAt", "End"),
      choice("status", "Status", BOOKING_STATUSES),
      NOTES,
      user("ownerId", "Host"),
    ],
  },
  article: {
    entityType: "kb_article",
    fields: [
      text("title", "Title"),
      text("body", "Text"),
      choice("status", "Status", KB_ARTICLE_STATUSES),
      user("authorId", "Author"),
    ],
  },
  /** The builder adds the fields of the object itself, as `fieldValues.<key>`. */
  custom_record: {
    entityType: "custom_object_record",
    fields: [text("objectType", "Object"), text("displayName", "Name"), OWNER],
  },
}

/** Where an event carries something else than the other events of its record. */
const SPECIAL: Readonly<Record<string, Partial<TriggerRecord>>> = {
  "pipeline.created": { fields: [text("pipeline.name", "Name")] },
  "pipeline.updated": { fields: [text("name", "Name"), DESCRIPTION] },
  "pipeline.stage_reordered": { fields: [text("pipeline.name", "Name")] },
  "form.submitted": {
    entityType: "form_submission",
    fields: [text("submitterEmail", "Email of the sender"), record("formId", "Form")],
  },
  "email.received": {
    fields: [text("fromAddress", "From address"), text("subject", "Subject"), DIRECTION, STATUS],
  },
  "email.thread_linked": {
    entityType: "email_thread",
    fields: [
      text("subject", "Subject"),
      choice("status", "Status", emailThreadStatusSchema.options),
      OWNER,
      ...LINKS,
    ],
  },
  "ticket.commented": {
    fields: [
      yesNo("comment.isInternal", "Internal note"),
      text("comment.body", "Comment text"),
      ...(RECORDS.ticket?.fields ?? []),
    ],
  },
}

/** Where the words of the event name do not make a sentence anybody would say. */
const LABELS: Readonly<Record<string, string>> = {
  "deal.stage_changed": "Deal moved to another stage",
  "pipeline.stage_reordered": "Pipeline stages reordered",
  "calendar.event_created": "Calendar event created",
  "email.bounced": "Email could not be delivered",
  "email.complained": "Email marked as spam",
  "email.thread_linked": "Email conversation linked to a record",
  "message.received": "WhatsApp message received",
  "message.sent": "WhatsApp message sent",
  "call.recording_ready": "Call recording added",
  "ticket.assigned": "Ticket assigned to somebody",
  "ticket.escalated": "Ticket priority raised",
  "ticket.commented": "Comment added to a ticket",
  "booking.created": "Meeting booked",
  "booking.cancelled": "Booked meeting cancelled",
  // Never a trigger, but webhooks offer them under the same names.
  "agent.completed": "AI agent finished",
  "ai.action_requested": "AI action waits for approval",
  "ai.action_reverted": "AI action undone",
  "ai.tool_called": "AI used a tool",
  "compliance.data_request_created": "Privacy request created",
  "cs_account.created": "Customer account created",
  "cs_account.health_scored": "Customer health score updated",
  "portal.login": "Portal sign-in",
  "portal.magic_link_requested": "Portal sign-in link requested",
  "schema.updated": "Fields of a custom object changed",
  "user.invited": "Person invited to the workspace",
  "user.invite_revoked": "Invitation withdrawn",
  [UnavailableEvents.PersonMerged]: "People merged",
  [UnavailableEvents.CalendarEventSynced]: "Calendar event synced",
  [UnavailableEvents.RenewalUpcoming]: "Renewal coming up",
  [UnavailableEvents.SearchExecuted]: "Search run",
  [UnavailableEvents.CommandExecuted]: "Command run",
}

/**
 * Most events carry the record as it was next to the record as it is, so a
 * condition can compare the two. These say what came to be or is gone, and have
 * one state only.
 */
const ONE_STATE =
  /\.(.*created|submitted|uploaded|recorded|received|bounced|complained|.*deleted|recording_ready|commented)$/
const ALSO_ONE_STATE: readonly string[] = [
  CommunicationEvents.EmailSent,
  CommunicationEvents.MessageSent,
  CommunicationEvents.CallCompleted,
  ProductEvents.ProductArchived,
]

const ACTION_LABELS: Record<WorkflowActionType, string> = {
  create_task: "Create a task",
  update_field: "Update a field on the record",
  add_tag: "Add a tag",
  notify: "Send an in-app notification",
}

function sentence(name: string): string {
  const words = name.replace(/[._]/g, " ").replace(/^ai /, "AI ").trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** The name of an event in plain words, also for one that is no longer offered. */
export function describeEventName(event: string): string {
  return LABELS[event] ?? sentence(event)
}

/**
 * What can follow from an event. Writing to the record needs a record that
 * still exists and that a workflow may write to. Tags go along with it: they are
 * kept for the same records, and no page shows them on any other.
 */
function actionsFor(event: string, entityType: string): WorkflowActionType[] {
  const writable = WORKFLOW_WRITABLE_RECORDS.includes(entityType) && !event.endsWith(".deleted")
  return WORKFLOW_ACTION_TYPES.filter(
    (type) => writable || (type !== "update_field" && type !== "add_tag"),
  )
}

export function describeWorkflowTrigger(event: string): WorkflowTriggerDescriptor {
  const domain = event.split(".")[0] ?? event
  const record = { entityType: domain, fields: [], ...RECORDS[domain], ...SPECIAL[event] }
  return {
    event,
    label: describeEventName(event),
    domain,
    entityType: record.entityType,
    fields: [...record.fields],
    hasBefore: !ONE_STATE.test(event) && !ALSO_ONE_STATE.includes(event),
    actions: actionsFor(event, record.entityType),
  }
}

/** Build the builder catalogue from the event constants (never literals). */
export function describeWorkflowCatalogue(): WorkflowCatalogue {
  return {
    triggers: WORKFLOW_TRIGGER_EVENTS.map(describeWorkflowTrigger),
    unavailableTriggers: Object.values(UnavailableEvents).map((event) => ({
      event,
      label: describeEventName(event),
    })),
    actions: WORKFLOW_ACTION_TYPES.map((type) => ({ type, label: ACTION_LABELS[type] })),
    maxActions: WORKFLOW_MAX_ACTIONS,
    maxCascadeDepth: WORKFLOW_MAX_CASCADE_DEPTH,
  }
}

/** Why this workflow could never do its work, in a sentence for its author. Null when it can. */
export function explainImpossibleAction(
  triggerEvent: string,
  actions: readonly { type: string }[],
): string | null {
  if (!isWorkflowTriggerEvent(triggerEvent)) return null
  const trigger = describeWorkflowTrigger(triggerEvent)
  const impossible = actions.find(
    (action) => !trigger.actions.some((possible) => possible === action.type),
  )
  if (impossible === undefined) return null
  const label = ACTION_LABELS[impossible.type as WorkflowActionType] ?? sentence(impossible.type)
  return `"${label}" does not work with the trigger "${trigger.label}". Remove this action or choose another trigger.`
}

/** The same question for switching a workflow on, where the trigger must still exist too. */
export function explainWhyItCannotRun(
  triggerEvent: string,
  actions: readonly { type: string }[],
): string | null {
  if (!isWorkflowTriggerEvent(triggerEvent)) {
    return `The trigger "${describeEventName(triggerEvent)}" is not available. Choose another trigger first.`
  }
  return explainImpossibleAction(triggerEvent, actions)
}
