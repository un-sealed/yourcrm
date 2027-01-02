import type { BadgeTone } from "@unsealed-crm/ui"

/**
 * Client-side contracts for the AI approval queue.
 *
 * The server owns every decision here — this file only shapes what the
 * reviewer sees. Nothing in it may become a second permission check: the
 * page hides buttons for convenience, the API refuses for real.
 */

export type AiActionType = "create" | "update" | "delete" | "send_external"

export type AiActionRequestStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "applied"
  | "reverted"
  | "expired"

export type AiActionApproval = {
  id: string
  decision: string
  approverId: string
  approverRole: string | null
  requesterRole: string | null
  reason: string | null
  createdAt: string
}

/** One proposed mutation, as `GET /api/v1/ai/governance/requests` returns it. */
export type AiActionRequest = {
  id: string
  workspaceId: string
  actorType: string
  actorId: string
  agentId: string | null
  model: string | null
  runId: string | null
  correlationId: string | null
  objectType: string
  recordId: string | null
  action: string
  before: unknown
  after: unknown
  rationale: string | null
  status: string
  policyMode: string
  requestedRole: string | null
  expiresAt: string | null
  decidedAt: string | null
  appliedAt: string | null
  applyError: string | null
  revertedAt: string | null
  createdAt: string
  updatedAt: string
  approval?: AiActionApproval | null
}

export type AiActionRequestsResponse = {
  data: AiActionRequest[]
  pagination: { nextCursor: string | null; limit: number }
}

export type AiGovernanceCatalogue = {
  actions: string[]
  statuses: string[]
  modes: { mode: string; label: string; detail: string }[]
  policyModes: string[]
  appliableObjects: string[]
}

export const AI_STATUS_TONES: Record<string, BadgeTone> = {
  pending: "warning",
  approved: "info",
  applied: "success",
  rejected: "destructive",
  reverted: "outline",
  expired: "secondary",
}

export const AI_STATUS_LABELS: Record<string, string> = {
  pending: "Waiting for review",
  approved: "Approved, not applied",
  applied: "Applied",
  rejected: "Rejected",
  reverted: "Undone",
  expired: "Expired",
}

/** What the workspace's rule said about a proposal. */
export const AI_POLICY_LABELS: Record<string, string> = {
  require_approval: "Needs approval",
  auto_apply: "Applies automatically",
  forbidden: "Not allowed",
}

export const AI_ACTION_LABELS: Record<string, string> = {
  create: "Create",
  update: "Update",
  delete: "Delete",
  send_external: "Send externally",
}

/**
 * The name of a field, an object or a rule as people would write it:
 * "jobTitle" and "job_title" are "job title", "ownerId" is "owner".
 */
export function aiWords(name: string): string {
  const words = name
    .replace(/(?:_i|I)ds?$/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_\s]+/g, " ")
    .trim()
    .toLowerCase()
  return words === "" ? name : words
}

/** The same at the start of a line. */
export function aiLabel(name: string): string {
  const words = aiWords(name)
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/* ---------------------------------- diff ---------------------------------- */

export type AiDiffRow = {
  field: string
  before: string
  after: string
  changed: boolean
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/

/** Render one value for a diff cell. `—` means "nothing here". */
export function formatAiValue(value: unknown): string {
  if (value === undefined || value === null || value === "") return "—"
  if (typeof value === "string") {
    const time = ISO_TIME.test(value) ? new Date(value) : null
    return time === null || Number.isNaN(time.getTime()) ? value : time.toLocaleString()
  }
  if (typeof value === "number") return String(value)
  if (typeof value === "boolean") return value ? "Yes" : "No"
  if (Array.isArray(value)) {
    return value.length === 0 ? "—" : value.map(formatAiValue).join(", ")
  }
  // One line per entry, such as the fields of an address.
  return Object.entries(value)
    .map(([key, entry]) => `${aiLabel(key)}: ${formatAiValue(entry)}`)
    .join("\n")
}

/** The value itself, so that two times shown as the same minute still count as a change. */
function exactly(value: unknown): string {
  return value === undefined || value === null || value === "" ? "" : JSON.stringify(value)
}

/**
 * Field-by-field diff of the recorded before/after.
 *
 * The union of both key sets, in a stable order, so a reviewer sees what
 * would be REMOVED as clearly as what would be added. A non-object payload
 * (a whole record being created or deleted) becomes a single `record` row,
 * because that is honestly what is changing.
 */
export function aiDiffRows(before: unknown, after: unknown): AiDiffRow[] {
  if (!isRecord(before) && !isRecord(after)) {
    const beforeText = formatAiValue(before)
    const afterText = formatAiValue(after)
    if (beforeText === "—" && afterText === "—") return []
    return [{ field: "record", before: beforeText, after: afterText, changed: true }]
  }
  const beforeObj = isRecord(before) ? before : {}
  const afterObj = isRecord(after) ? after : {}
  const fields = [...new Set([...Object.keys(beforeObj), ...Object.keys(afterObj)])].sort()
  return fields.map((field) => {
    return {
      field,
      before: formatAiValue(beforeObj[field]),
      after: formatAiValue(afterObj[field]),
      changed: exactly(beforeObj[field]) !== exactly(afterObj[field]),
    }
  })
}

/** A longer value is only readable in the table below the heading. */
const HEADING_VALUE_MAX = 60

/** One-line summary for a queue row. */
export function describeAiRequest(request: AiActionRequest): string {
  const verb = AI_ACTION_LABELS[request.action] ?? aiLabel(request.action)
  const target = aiWords(request.objectType)
  const changed = aiDiffRows(request.before, request.after).filter((row) => row.changed)
  const [first] = changed
  if (first === undefined) return `${verb} ${target}`
  if (changed.length > 1) return `${verb} ${target}: ${String(changed.length)} fields`
  const short = first.after.length <= HEADING_VALUE_MAX && !first.after.includes("\n")
  return `${verb} ${target}: ${aiWords(first.field)}${short ? ` → ${first.after}` : ""}`
}

/**
 * Who proposed it, in words a reviewer can act on. `agentNames` maps the id
 * of an agent to its name; an agent that is gone or unknown has none. The
 * model is there for system admins only.
 */
export function describeAiProposer(
  request: AiActionRequest,
  agentNames: Readonly<Record<string, string>> = {},
): string {
  const agent = request.agentId === null ? undefined : agentNames[request.agentId]
  const who = request.actorType === "agent" ? (agent ?? "An AI agent") : "A person"
  return request.model === null ? who : `${who} · ${request.model}`
}

export function formatAiTimestamp(value: string | null): string {
  return value === null ? "—" : new Date(value).toLocaleString()
}

/** Only a pending request can be decided; only an applied one undone. */
export function canDecide(request: AiActionRequest): boolean {
  return request.status === "pending"
}

export function canRevert(request: AiActionRequest): boolean {
  return request.status === "applied"
}
