import type { BadgeTone, FilterTree } from "@unsealed-crm/ui"

/**
 * Client-side contracts for the automation module.
 *
 * The filter model is `@unsealed-crm/ui`'s `FilterTree` — the same tree the
 * server stores in `workflows.conditions` and evaluates at run time. The
 * builder round-trips without a translation layer, which is the whole
 * point of having exactly one filter model.
 */

export type WorkflowActionType = "create_task" | "update_field" | "add_tag" | "notify"

export type WorkflowAction =
  | {
      type: "create_task"
      title: string
      description?: string | null
      priority?: string | null
      dueInDays?: number | null
      assigneeId?: string | null
    }
  | { type: "update_field"; field: string; value: string | number | boolean | null }
  | { type: "add_tag"; tag: string }
  | { type: "notify"; userId?: string | null; title: string; body?: string | null }

/** A workflow as returned by `GET /api/v1/automation` (envelope `data`). */
export type Workflow = {
  id: string
  workspaceId: string
  name: string
  description: string | null
  triggerEvent: string
  triggerEntityType: string | null
  conditions: FilterTree | null
  actions: WorkflowAction[]
  status: string
  ownerId: string | null
  lastRunAt: string | null
  createdAt: string
  updatedAt: string
}

export type WorkflowsListResponse = {
  data: Workflow[]
  pagination: { nextCursor: string | null; limit: number }
}

export type WorkflowRunStatus = "queued" | "running" | "succeeded" | "failed" | "skipped"

export type WorkflowRun = {
  id: string
  workflowId: string
  triggerEvent: string
  triggerEventId: string
  entityType: string | null
  entityId: string | null
  status: string
  depth: number
  actorId: string | null
  actorRole: string | null
  error: string | null
  startedAt: string | null
  finishedAt: string | null
  createdAt: string
}

export type WorkflowRunStep = {
  id: string
  stepIndex: number
  actionType: string
  status: string
  result: unknown
  error: string | null
}

export type WorkflowRunDetail = WorkflowRun & { steps: WorkflowRunStep[] }

export type WorkflowRunsListResponse = {
  data: WorkflowRun[]
  pagination: { nextCursor: string | null; limit: number }
}

export type WorkflowTriggerField = {
  /** As a condition and a `{{placeholder}}` write it. */
  name: string
  label: string
  /** `user` and `record` hold an id, which nobody can type. */
  type: "text" | "number" | "date" | "select" | "user" | "record"
  options?: { value: string; label: string }[]
}

export type WorkflowTrigger = {
  event: string
  label: string
  domain: string
  /** The kind of record the event is about, which is not always its prefix. */
  entityType: string
  fields: WorkflowTriggerField[]
  /** True when a condition can also look at the record before the change. */
  hasBefore: boolean
  /** The actions that can work for this trigger. */
  actions: WorkflowActionType[]
}

/** `GET /api/v1/automation/catalogue` — the server's own vocabulary. */
export type WorkflowCatalogue = {
  triggers: WorkflowTrigger[]
  /** Names a saved automation may still have although nothing causes them any more. */
  unavailableTriggers: { event: string; label: string }[]
  actions: { type: string; label: string }[]
  targets: { objectType: string; fields: string[] }[]
  maxActions: number
  maxCascadeDepth: number
}

export const ACTION_TYPE_OPTIONS: { value: WorkflowActionType; label: string }[] = [
  { value: "create_task", label: "Create a task" },
  { value: "update_field", label: "Update a field on the record" },
  { value: "add_tag", label: "Add a tag" },
  { value: "notify", label: "Send an in-app notification" },
]

/** For runs and for their steps. Only a step can be `interrupted`. */
export const RUN_STATUS_TONES: Record<string, BadgeTone> = {
  queued: "secondary",
  running: "info",
  succeeded: "success",
  failed: "destructive",
  skipped: "outline",
  interrupted: "warning",
}

/** A blank action of the requested type, so the editor never posts junk. */
export function emptyWorkflowAction(type: WorkflowActionType): WorkflowAction {
  switch (type) {
    case "create_task":
      return { type: "create_task", title: "" }
    case "update_field":
      return { type: "update_field", field: "", value: "" }
    case "add_tag":
      return { type: "add_tag", tag: "" }
    case "notify":
      return { type: "notify", title: "" }
  }
}

/** Client-side mirror of the server's validation, for inline feedback. */
export function describeActionProblem(action: WorkflowAction): string | null {
  switch (action.type) {
    case "create_task":
      return action.title.trim() === "" ? "A task needs a title." : null
    case "update_field":
      return action.field.trim() === "" ? "Choose the field to update." : null
    case "add_tag":
      return action.tag.trim() === "" ? "Name the tag to add." : null
    case "notify":
      return action.title.trim() === "" ? "A notification needs a title." : null
  }
}

export function triggerOf(
  catalogue: WorkflowCatalogue | null | undefined,
  event: string,
): WorkflowTrigger | undefined {
  return catalogue?.triggers.find((trigger) => trigger.event === event)
}

/**
 * A trigger in words. `available` is false when nothing causes the event any
 * more, so an automation that waits for it never runs.
 */
export function describeTrigger(
  event: string,
  catalogue?: WorkflowCatalogue | null,
): { label: string; available: boolean } {
  const offered = triggerOf(catalogue, event)
  if (offered !== undefined) return { label: offered.label, available: true }
  const retired = catalogue?.unavailableTriggers.find((trigger) => trigger.event === event)
  const words = event.replace(/[._]/g, " ")
  return {
    label: retired?.label ?? words.charAt(0).toUpperCase() + words.slice(1),
    // While the catalogue is missing nobody can say that it is gone.
    available: catalogue === null || catalogue === undefined,
  }
}

/** "Ticket created" becomes "ticket created", but WhatsApp and SKU keep their spelling. */
export function midSentence(label: string): string {
  const first = label.split(" ")[0] ?? ""
  return /[A-Z]/.test(first.slice(1)) ? label : label.charAt(0).toLowerCase() + label.slice(1)
}

/** One-line human summary of an action, for list rows and run history. */
export function describeAction(action: WorkflowAction, trigger?: WorkflowTrigger): string {
  switch (action.type) {
    case "create_task":
      return `Create task "${action.title}"`
    case "update_field": {
      const field = trigger?.fields.find((candidate) => candidate.name === action.field)
      const label = field === undefined ? action.field : midSentence(field.label)
      if (field?.type === "user" || field?.type === "record") return `Change ${label}`
      const value = String(action.value)
      return `Set ${label} to ${field?.options?.find((o) => o.value === value)?.label ?? value}`
    }
    case "add_tag":
      return `Add tag "${action.tag}"`
    case "notify":
      return `Notify ${action.userId ? "a colleague" : "the workflow owner"}: "${action.title}"`
  }
}

/** Human summary of a whole definition, e.g. on the list page. */
export function describeWorkflow(
  workflow: Pick<Workflow, "triggerEvent" | "actions">,
  catalogue?: WorkflowCatalogue | null,
): string {
  const when = `When ${midSentence(describeTrigger(workflow.triggerEvent, catalogue).label)}`
  const [first, ...rest] = workflow.actions ?? []
  if (first === undefined) return when
  const then = `${when} → ${describeAction(first, triggerOf(catalogue, workflow.triggerEvent))}`
  return rest.length === 0 ? then : `${then} +${rest.length} more`
}

/** An action in words, for the run history. */
export function describeActionType(type: string): string {
  return ACTION_TYPE_OPTIONS.find((option) => option.value === type)?.label ?? type
}

export function formatRunTimestamp(value: string | null): string {
  return value === null ? "—" : new Date(value).toLocaleString()
}
