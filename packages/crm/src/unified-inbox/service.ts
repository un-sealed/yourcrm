import { ConversationEvents } from "@unsealed-crm/events"
import { requirePermission } from "@unsealed-crm/permissions"
import { createDomainEventEmitter } from "../domain-events"
import {
  assignInboxItemSchema,
  inboxItemQuerySchema,
  inboxItemRefSchema,
  type InboxItemRef,
} from "./schemas"
import { INBOX_PERMISSION_OBJECT, inboxVisibilityScope, readableInboxChannels } from "./visibility"
import type {
  InboxAssignmentFilter,
  InboxItemRecord,
  InboxListResult,
  InboxStatePatch,
  UnifiedInboxServiceContext,
  UnifiedInboxServiceDeps,
} from "./types"

export class InboxItemNotFoundError extends Error {
  readonly code = "NOT_FOUND"
  constructor(channel: string, sourceId: string) {
    super(`inbox item ${channel}:${sourceId} not found`)
    this.name = "InboxItemNotFoundError"
  }
}

function permissionOf(
  ctx: UnifiedInboxServiceContext,
  action: "read" | "create" | "update" | "delete",
) {
  return {
    workspaceId: ctx.workspaceId,
    actorId: ctx.actorId,
    role: ctx.role ?? "viewer",
    object: INBOX_PERMISSION_OBJECT,
    action,
  }
}

/**
 * What a conversation event carries. The owner of the assignment is
 * `assigneeId`, as on tickets and tasks, and the text of the last message
 * stays out: whoever may read the conversation opens it.
 */
function conversationState(item: InboxItemRecord): Record<string, unknown> {
  return {
    id: item.id,
    channel: item.channel,
    sourceId: item.sourceId,
    title: item.title ?? null,
    participant: item.participant ?? null,
    status: item.status ?? null,
    ownerId: item.ownerId ?? null,
    assigneeId: item.assignedTo ?? null,
    personId: item.personId ?? null,
    companyId: item.companyId ?? null,
    dealId: item.dealId ?? null,
    readAt: item.readAt ?? null,
    archivedAt: item.archivedAt ?? null,
  }
}

/** The event a change to the overlay amounts to, or null when nothing changed. */
function conversationEventOf(before: InboxItemRecord, after: InboxItemRecord): string | null {
  const was = conversationState(before)
  const is = conversationState(after)
  if (was.assigneeId !== is.assigneeId) {
    return is.assigneeId === null ? ConversationEvents.Unassigned : ConversationEvents.Assigned
  }
  if (is.archivedAt !== null && was.archivedAt === null) return ConversationEvents.Archived
  if (is.readAt !== null && String(is.readAt) !== String(was.readAt)) return ConversationEvents.Read
  return null
}

/**
 * Unified inbox domain service (spec 15-unified-inbox, P0).
 *
 * THIS MODULE IS AN AGGREGATOR. Email, WhatsApp and Calling own their
 * conversations, their threading, their composers and their detail views. The
 * inbox adds exactly three things on top: one ordered cross-channel stream,
 * assignment, and read/archive state. It reads the three modules' data through
 * the store port and writes only its own overlay — nothing here mutates an
 * email thread, a WhatsApp conversation or a call.
 *
 * Every method:
 *  1. calls `requirePermission()` FIRST, before any read or write;
 *  2. resolves channel access + record visibility (`./visibility.ts`) and
 *     hands them to the store, which filters in SQL;
 *  3. emits the domain event and writes an audit row with before/after
 *     (mutations only).
 *
 * EVENTS. `conversation.assigned`, `.unassigned`, `.read` and `.archived`,
 * each only when it changes something: taking a conversation that is already
 * yours is not news. The messages themselves are announced by the channel
 * they came through. There is no `conversation.closed`, because the inbox
 * has no closed state.
 */
export function createUnifiedInboxService(deps: UnifiedInboxServiceDeps) {
  const emit = createDomainEventEmitter(deps.events)

  function assignmentFilterOf(
    ctx: UnifiedInboxServiceContext,
    query: { assigned: "anyone" | "me" | "unassigned"; assignedTo?: string },
  ): InboxAssignmentFilter {
    if (query.assignedTo !== undefined) return { kind: "user", userId: query.assignedTo }
    if (query.assigned === "me") return { kind: "user", userId: ctx.actorId }
    if (query.assigned === "unassigned") return { kind: "unassigned" }
    return { kind: "any" }
  }

  /**
   * One page of the merged stream. Channels the caller may not read are
   * dropped before the query, and record visibility travels with it — an
   * actor can never page past an item they are not allowed to see.
   */
  async function list(
    ctx: UnifiedInboxServiceContext,
    rawQuery: unknown,
  ): Promise<InboxListResult> {
    requirePermission(permissionOf(ctx, "read"))
    const query = inboxItemQuerySchema.parse(rawQuery)
    return deps.store.list(ctx.workspaceId, {
      channels: readableInboxChannels(ctx, query.channel),
      scope: inboxVisibilityScope(ctx),
      limit: query.limit,
      cursor: query.cursor,
      order: query.order,
      unread: query.unread === undefined ? undefined : query.unread === "true",
      archived: query.archived === undefined ? undefined : query.archived === "true",
      assignment: assignmentFilterOf(ctx, query),
      personId: query.personId,
      companyId: query.companyId,
      dealId: query.dealId,
    })
  }

  /** Load one item, or throw. Used by the route and by every mutation below. */
  async function get(ctx: UnifiedInboxServiceContext, rawRef: unknown): Promise<InboxItemRecord> {
    requirePermission(permissionOf(ctx, "read"))
    const ref = inboxItemRefSchema.parse(rawRef)
    return load(ctx, ref)
  }

  async function load(
    ctx: UnifiedInboxServiceContext,
    ref: InboxItemRef,
  ): Promise<InboxItemRecord> {
    // A channel the caller may not read behaves exactly like a missing item.
    if (readableInboxChannels(ctx, ref.channel).length === 0) {
      throw new InboxItemNotFoundError(ref.channel, ref.sourceId)
    }
    const found = await deps.store.findItem(
      ctx.workspaceId,
      ref.channel,
      ref.sourceId,
      inboxVisibilityScope(ctx),
    )
    if (!found) throw new InboxItemNotFoundError(ref.channel, ref.sourceId)
    return found
  }

  /**
   * Shared mutation path: permission, load (which enforces visibility), write
   * the overlay patch, reload, announce, audit. Returns the item as it now
   * stands.
   */
  async function mutate(
    ctx: UnifiedInboxServiceContext,
    rawRef: unknown,
    action: string,
    patch: (before: InboxItemRecord) => InboxStatePatch,
  ): Promise<InboxItemRecord> {
    requirePermission(permissionOf(ctx, "update"))
    const ref = inboxItemRefSchema.parse(rawRef)
    const before = await load(ctx, ref)
    await deps.store.setState(
      ctx.workspaceId,
      ref.channel,
      ref.sourceId,
      patch(before),
      ctx.actorId,
    )
    const after = await load(ctx, ref)
    const event = conversationEventOf(before, after)
    if (event !== null) {
      await emit(ctx, {
        event,
        entityType: INBOX_PERMISSION_OBJECT,
        entityId: before.id,
        before: conversationState(before),
        after: conversationState(after),
      })
    }
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action,
      object: INBOX_PERMISSION_OBJECT,
      recordId: before.id,
      before,
      after,
      correlationId: ctx.correlationId,
    })
    return after
  }

  /** Assign the conversation to a user, or unassign it when `assigneeId` is null. */
  async function assign(
    ctx: UnifiedInboxServiceContext,
    rawRef: unknown,
    rawInput: unknown,
  ): Promise<InboxItemRecord> {
    const input = assignInboxItemSchema.parse(rawInput)
    if (input.assigneeId === null) return unassign(ctx, rawRef)
    return mutate(ctx, rawRef, "assign", () => ({
      assignedTo: input.assigneeId,
      assignedAt: new Date(),
      assignedBy: ctx.actorId,
    }))
  }

  /**
   * Assign the conversation to the caller. The canonical shared-inbox action
   * ("I'll take this"), and the only assignment the UI can offer until a
   * workspace-members endpoint exists to pick somebody else from — see the
   * gap note in `apps/web/app/app/inbox/types.ts`.
   */
  async function claim(ctx: UnifiedInboxServiceContext, rawRef: unknown): Promise<InboxItemRecord> {
    return mutate(ctx, rawRef, "assign", () => ({
      assignedTo: ctx.actorId,
      assignedAt: new Date(),
      assignedBy: ctx.actorId,
    }))
  }

  async function unassign(
    ctx: UnifiedInboxServiceContext,
    rawRef: unknown,
  ): Promise<InboxItemRecord> {
    return mutate(ctx, rawRef, "unassign", () => ({
      assignedTo: null,
      assignedAt: null,
      assignedBy: ctx.actorId,
    }))
  }

  /**
   * Mark read. The watermark is stamped from the item's own last activity,
   * not from `now()`: stamping `now()` would also mark a message that arrives
   * in the same second as already read.
   */
  async function markRead(
    ctx: UnifiedInboxServiceContext,
    rawRef: unknown,
  ): Promise<InboxItemRecord> {
    return mutate(ctx, rawRef, "mark_read", (before) => ({ readAt: readWatermark(before) }))
  }

  async function markUnread(
    ctx: UnifiedInboxServiceContext,
    rawRef: unknown,
  ): Promise<InboxItemRecord> {
    return mutate(ctx, rawRef, "mark_unread", () => ({ readAt: null }))
  }

  async function archive(
    ctx: UnifiedInboxServiceContext,
    rawRef: unknown,
  ): Promise<InboxItemRecord> {
    return mutate(ctx, rawRef, "archive", () => ({ archivedAt: new Date() }))
  }

  async function unarchive(
    ctx: UnifiedInboxServiceContext,
    rawRef: unknown,
  ): Promise<InboxItemRecord> {
    return mutate(ctx, rawRef, "unarchive", () => ({ archivedAt: null }))
  }

  return { list, get, assign, claim, unassign, markRead, markUnread, archive, unarchive }
}

/**
 * The read watermark for "mark read": the item's last activity, or now when
 * the store did not report one. Exported for the API-layer adapter's tests.
 */
export function readWatermark(item: InboxItemRecord, now: Date = new Date()): Date {
  const sortAt = item.sortAt
  if (sortAt instanceof Date) return sortAt
  if (typeof sortAt === "string") {
    const parsed = new Date(sortAt)
    if (!Number.isNaN(parsed.getTime())) return parsed
  }
  return now
}

export type UnifiedInboxService = ReturnType<typeof createUnifiedInboxService>
