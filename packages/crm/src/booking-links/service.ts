import { CalendarEventNotFoundError, fromWorkspaceLocalParts } from "../calendar"
import { createDomainEventEmitter } from "../domain-events"
import type { ServiceContext } from "../index"
import { BookingEvents } from "@unsealed-crm/events"
import { requirePermission } from "@unsealed-crm/permissions"
import { RefusedError } from "@unsealed-crm/validation"
import {
  bookingAvailabilityQuerySchema,
  bookingLinkQuerySchema,
  bookingQuerySchema,
  cancelBookingSchema,
  createBookingLinkSchema,
  createBookingSchema,
  replaceBookingAvailabilityRulesSchema,
  updateBookingLinkSchema,
} from "./schemas"
import { computeBookableSlots, isBookableSlot } from "./slots"
import type {
  BookingAvailabilityRuleRecord,
  BookingBusyInterval,
  BookingLinkListResult,
  BookingLinkRecord,
  BookingLinksServiceContext,
  BookingLinksServiceDeps,
  BookingLinkWithRules,
  BookingListResult,
  BookingRecord,
  BookingSlot,
} from "./types"

/**
 * Booking Links domain service (spec 48-booking-links, P0). Mirrors the
 * people reference (`../people/service.ts`) for the authenticated
 * management surface:
 *
 *  1. every authenticated method calls `requirePermission()` FIRST;
 *  2. does the work through the injected `BookingLinksStore` port;
 *  3. writes the audit row with before/after (mutations only).
 *
 * DOMAIN EVENTS: `booking_link.created`, `booking.created` and
 * `booking.cancelled`. A booking event carries the link's title and owner
 * next to the booking, see `bookingState`. There is no `booking.rescheduled`:
 * a booking cannot be moved, only cancelled and made again. The calendar
 * event of a confirmed booking goes through the real `CalendarService`, so
 * `calendar.event_created` fires for that half of the flow.
 *
 * `getPublicLink` / `getAvailability` / `submitBooking` are the
 * unauthenticated public surface (mirrors `../forms/service.ts`'s
 * `getPublic` / `submit`): no actor exists, so instead of a permission
 * check they gate on the link being `active`, and their responses are
 * hand-built DTOs (never a passthrough of the stored row) so they cannot
 * leak owner identity, other bookings, or calendar event details.
 */

export class BookingLinkNotFoundError extends Error {
  readonly code = "NOT_FOUND"
  constructor(id: string) {
    super(`booking link ${id} not found`)
    this.name = "BookingLinkNotFoundError"
  }
}

export class BookingNotFoundError extends Error {
  readonly code = "NOT_FOUND"
  constructor(id: string) {
    super(`booking ${id} not found`)
    this.name = "BookingNotFoundError"
  }
}

/** The requested `startAt` is not (or no longer) a real bookable slot. The visitor reads the message. */
export class BookingSlotUnavailableError extends Error {
  readonly code = "BOOKING_SLOT_UNAVAILABLE"
  constructor() {
    super("This time is no longer available. Please choose another one.")
    this.name = "BookingSlotUnavailableError"
  }
}

function permissionOf(
  ctx: BookingLinksServiceContext,
  action: "read" | "create" | "update" | "delete",
) {
  return {
    workspaceId: ctx.workspaceId,
    actorId: ctx.actorId,
    role: ctx.role ?? "viewer",
    object: "booking_link",
    action,
  }
}

/** Read a numeric field off a pass-through record without `any`. */
function num(record: Record<string, unknown>, key: string, fallback = 0): number {
  const value = record[key]
  return typeof value === "number" ? value : fallback
}

function str(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key]
  return typeof value === "string" ? value : undefined
}

/**
 * What a booking event carries: the booking, plus the title and the owner of
 * its link. The stored row only knows the link's id, and whoever reads the
 * event has to tell the right person what was booked.
 */
function bookingState(
  booking: BookingRecord,
  bookingLink: BookingLinkRecord,
): Record<string, unknown> {
  return {
    ...booking,
    title: str(bookingLink, "title") ?? null,
    ownerId: str(bookingLink, "ownerId") ?? null,
  }
}

export function createBookingLinksService(deps: BookingLinksServiceDeps) {
  const emit = createDomainEventEmitter(deps.events)

  /**
   * Act "as the link owner" for calls into the calendar service. A booking
   * link's confirmed booking creates an event on its owner's calendar
   * exactly as if the owner had created it themselves, so the owner's own
   * identity is the correct actor — including from the public (no-session)
   * booking flow, which otherwise has no caller to attribute the write to.
   */
  function ownerCtx(bookingLink: BookingLinkRecord, correlationId?: string): ServiceContext {
    return {
      workspaceId: str(bookingLink, "workspaceId") ?? "",
      actorId: str(bookingLink, "ownerId") ?? "",
      role: "owner",
      correlationId,
    }
  }

  /**
   * The public page of a link is closed while its owner is not an active
   * member (`findActiveBySlug`). Staff would see an "active" link that does
   * not work, so every answer to them says whether the owner is still there.
   */
  async function withOwnerState(
    workspaceId: string,
    links: BookingLinkRecord[],
  ): Promise<BookingLinkRecord[]> {
    const ownerOf = (link: BookingLinkRecord) => str(link, "ownerId") ?? ""
    const active = await deps.store.findActiveMembers(workspaceId, links.map(ownerOf))
    return links.map((link) => ({ ...link, ownerActive: active.has(ownerOf(link)) }))
  }

  async function oneWithOwnerState(link: BookingLinkRecord): Promise<BookingLinkRecord> {
    const [marked] = await withOwnerState(link.workspaceId, [link])
    return marked ?? link
  }

  /** A link given to someone who cannot sign in would be closed from the start. */
  async function assertOwnerIsMember(workspaceId: string, ownerId: string): Promise<void> {
    const active = await deps.store.findActiveMembers(workspaceId, [ownerId])
    if (!active.has(ownerId)) {
      throw new RefusedError("The owner must be an active member of this workspace.", "ownerId")
    }
  }

  async function list(
    ctx: BookingLinksServiceContext,
    rawQuery: unknown,
  ): Promise<BookingLinkListResult> {
    requirePermission(permissionOf(ctx, "read"))
    const query = bookingLinkQuerySchema.parse(rawQuery)
    const page = await deps.store.list(ctx.workspaceId, query)
    return { ...page, data: await withOwnerState(ctx.workspaceId, page.data) }
  }

  async function get(ctx: BookingLinksServiceContext, id: string): Promise<BookingLinkWithRules> {
    requirePermission(permissionOf(ctx, "read"))
    const found = await deps.store.findWithRules(ctx.workspaceId, id)
    if (!found) throw new BookingLinkNotFoundError(id)
    return { ...found, bookingLink: await oneWithOwnerState(found.bookingLink) }
  }

  async function create(
    ctx: BookingLinksServiceContext,
    rawInput: unknown,
  ): Promise<BookingLinkRecord> {
    requirePermission(permissionOf(ctx, "create"))
    const input = createBookingLinkSchema.parse(rawInput)
    await assertOwnerIsMember(ctx.workspaceId, input.ownerId)
    const bookingLink = await deps.store.create(
      ctx.workspaceId,
      input as Record<string, unknown>,
      ctx.actorId,
    )
    await emit(ctx, {
      event: BookingEvents.LinkCreated,
      entityType: "booking_link",
      entityId: bookingLink.id,
      after: bookingLink,
    })
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action: "create",
      object: "booking_link",
      recordId: bookingLink.id,
      after: bookingLink,
      correlationId: ctx.correlationId,
    })
    return oneWithOwnerState(bookingLink)
  }

  async function update(
    ctx: BookingLinksServiceContext,
    id: string,
    rawPatch: unknown,
  ): Promise<BookingLinkRecord> {
    requirePermission(permissionOf(ctx, "update"))
    const patch = updateBookingLinkSchema.parse(rawPatch)
    const before = await deps.store.findById(ctx.workspaceId, id)
    if (!before) throw new BookingLinkNotFoundError(id)
    // The same owner sent back unchanged is fine: a link of someone who left
    // can still be renamed or archived.
    if (patch.ownerId !== undefined && patch.ownerId !== before.ownerId) {
      await assertOwnerIsMember(ctx.workspaceId, patch.ownerId)
    }
    const after = await deps.store.update(
      ctx.workspaceId,
      id,
      patch as Record<string, unknown>,
      ctx.actorId,
    )
    if (!after) throw new BookingLinkNotFoundError(id)
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action: "update",
      object: "booking_link",
      recordId: id,
      before,
      after,
      correlationId: ctx.correlationId,
    })
    return oneWithOwnerState(after)
  }

  async function softDelete(
    ctx: BookingLinksServiceContext,
    id: string,
  ): Promise<BookingLinkRecord> {
    requirePermission(permissionOf(ctx, "delete"))
    const before = await deps.store.findById(ctx.workspaceId, id)
    if (!before) throw new BookingLinkNotFoundError(id)
    await deps.store.softDelete(ctx.workspaceId, id, ctx.actorId)
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action: "delete",
      object: "booking_link",
      recordId: id,
      before,
      correlationId: ctx.correlationId,
    })
    return before
  }

  async function restore(ctx: BookingLinksServiceContext, id: string): Promise<BookingLinkRecord> {
    requirePermission(permissionOf(ctx, "update"))
    await deps.store.restore(ctx.workspaceId, id)
    const after = await deps.store.findById(ctx.workspaceId, id)
    if (!after) throw new BookingLinkNotFoundError(id)
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action: "restore",
      object: "booking_link",
      recordId: id,
      after,
      correlationId: ctx.correlationId,
    })
    return oneWithOwnerState(after)
  }

  async function replaceRules(
    ctx: BookingLinksServiceContext,
    id: string,
    rawInput: unknown,
  ): Promise<BookingAvailabilityRuleRecord[]> {
    requirePermission(permissionOf(ctx, "update"))
    const { rules } = replaceBookingAvailabilityRulesSchema.parse(rawInput)
    const before = await deps.store.findWithRules(ctx.workspaceId, id)
    if (!before) throw new BookingLinkNotFoundError(id)
    const after = await deps.store.replaceRules(ctx.workspaceId, id, rules, ctx.actorId)
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action: "update",
      object: "booking_availability_rule",
      recordId: id,
      before: before.rules,
      after,
      correlationId: ctx.correlationId,
    })
    return after
  }

  async function listBookings(
    ctx: BookingLinksServiceContext,
    bookingLinkId: string,
    rawQuery: unknown,
  ): Promise<BookingListResult> {
    requirePermission(permissionOf(ctx, "read"))
    const query = bookingQuerySchema.parse(rawQuery)
    const link = await deps.store.findById(ctx.workspaceId, bookingLinkId)
    if (!link) throw new BookingLinkNotFoundError(bookingLinkId)
    return deps.store.listBookings(ctx.workspaceId, bookingLinkId, query)
  }

  /**
   * The meeting in the owner's calendar follows a cancelled booking, otherwise
   * the time stays busy and no visitor is offered it again. The owner may have
   * deleted or cancelled it there already, and then there is nothing to do.
   */
  async function cancelMeeting(
    bookingLink: BookingLinkRecord,
    booking: BookingRecord,
    correlationId?: string,
  ): Promise<void> {
    const calendarEventId = str(booking, "calendarEventId")
    if (!calendarEventId) return
    const ctx = ownerCtx(bookingLink, correlationId)
    const meeting = await deps.calendar.get(ctx, calendarEventId).catch((err: unknown) => {
      if (err instanceof CalendarEventNotFoundError) return null
      throw err
    })
    if (!meeting || meeting.event.status === "cancelled") return
    await deps.calendar.update(ctx, calendarEventId, { status: "cancelled" })
  }

  async function cancelBooking(
    ctx: BookingLinksServiceContext,
    bookingLinkId: string,
    bookingId: string,
    rawInput: unknown,
  ): Promise<BookingRecord> {
    requirePermission(permissionOf(ctx, "update"))
    const input = cancelBookingSchema.parse(rawInput ?? {})
    const link = await deps.store.findById(ctx.workspaceId, bookingLinkId)
    if (!link) throw new BookingLinkNotFoundError(bookingLinkId)
    const before = await deps.store.findBookingById(ctx.workspaceId, bookingId)
    if (!before || before.bookingLinkId !== bookingLinkId) throw new BookingNotFoundError(bookingId)
    if (before.status === "cancelled") {
      // Nothing to change or to announce. But the earlier attempt may have
      // stopped before it reached the calendar.
      await cancelMeeting(link, before, ctx.correlationId)
      return before
    }
    const after = await deps.store.cancelBooking(
      ctx.workspaceId,
      bookingId,
      input.reason,
      ctx.actorId,
    )
    if (!after) {
      // Somebody else cancelled it since `before` was read. That request takes
      // care of the calendar and the announcement.
      const current = await deps.store.findBookingById(ctx.workspaceId, bookingId)
      if (!current) throw new BookingNotFoundError(bookingId)
      return current
    }
    await emit(ctx, {
      event: BookingEvents.Cancelled,
      entityType: "booking",
      entityId: bookingId,
      before: bookingState(before, link),
      after: bookingState(after, link),
    })
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action: "cancel",
      object: "booking",
      recordId: bookingId,
      before,
      after,
      correlationId: ctx.correlationId,
    })
    // Last, because it is the one step that cancelling again repeats. If it
    // fails, the cancellation is already announced and in the audit log.
    await cancelMeeting(link, after, ctx.correlationId)
    return after
  }

  /** What the owner is committed to in `[fromUtc, toUtc]`, with room for the buffers. */
  function collectBusyIntervals(
    bookingLink: BookingLinkRecord,
    fromUtc: Date,
    toUtc: Date,
  ): Promise<BookingBusyInterval[]> {
    // A slot can start just before `toUtc`, and a meeting outside the range
    // can reach into a slot's buffer.
    const before = num(bookingLink, "bufferBeforeMinutes")
    const after = num(bookingLink, "durationMinutes") + num(bookingLink, "bufferAfterMinutes")
    const margin = Math.max(before, after) * 60_000
    return deps.store.listBusyIntervals(
      bookingLink.workspaceId,
      { id: bookingLink.id, ownerId: str(bookingLink, "ownerId") ?? "" },
      new Date(fromUtc.getTime() - margin),
      new Date(toUtc.getTime() + margin),
    )
  }

  /** Public: active-link-only lookup with no owner-identifying fields. */
  async function getPublicLink(slug: string): Promise<{
    slug: string
    title: string
    description: string | null
    durationMinutes: number
    location: string | null
    workspaceTimezone: string
  }> {
    const found = await deps.store.findActiveBySlug(slug)
    if (!found) throw new BookingLinkNotFoundError(slug)
    const { bookingLink } = found
    const workspaceTimezone = await deps.store.getWorkspaceTimezone(
      str(bookingLink, "workspaceId") ?? "",
    )
    return {
      slug: str(bookingLink, "slug") ?? slug,
      title: str(bookingLink, "title") ?? "",
      description: str(bookingLink, "description") ?? null,
      durationMinutes: num(bookingLink, "durationMinutes"),
      location: str(bookingLink, "location") ?? null,
      workspaceTimezone,
    }
  }

  /** Public: bookable slots only (free/busy) — never a busy interval's source. */
  async function getAvailability(slug: string, rawQuery: unknown): Promise<BookingSlot[]> {
    const query = bookingAvailabilityQuerySchema.parse(rawQuery)
    const found = await deps.store.findActiveBySlug(slug)
    if (!found) throw new BookingLinkNotFoundError(slug)
    const { bookingLink, rules } = found
    const workspaceTimezone = await deps.store.getWorkspaceTimezone(
      str(bookingLink, "workspaceId") ?? "",
    )
    const [fy, fm, fd] = query.from.split("-").map(Number)
    const rangeFromUtc = fromWorkspaceLocalMidnight(fy, fm, fd, query.timezone)
    const [ty, tm, td] = addCalendarDay(query.to)
    const rangeToUtc = new Date(
      fromWorkspaceLocalMidnight(ty, tm, td, query.timezone).getTime() - 1,
    )
    const busy = await collectBusyIntervals(bookingLink, rangeFromUtc, rangeToUtc)
    return computeBookableSlots({
      rules: rules.map((r) => ({
        dayOfWeek: num(r, "dayOfWeek"),
        startMinute: num(r, "startMinute"),
        endMinute: num(r, "endMinute"),
      })),
      durationMinutes: num(bookingLink, "durationMinutes"),
      bufferBeforeMinutes: num(bookingLink, "bufferBeforeMinutes"),
      bufferAfterMinutes: num(bookingLink, "bufferAfterMinutes"),
      minNoticeMinutes: num(bookingLink, "minNoticeMinutes"),
      maxDaysAhead: num(bookingLink, "maxDaysAhead", 30),
      workspaceTimezone,
      rangeFromUtc,
      rangeToUtc,
      busy,
    })
  }

  /**
   * Public: create a booking. Re-derives bookability server-side from the
   * same rule grid the availability list uses (never trusts the client's
   * chosen `startAt` at face value), then relies on the database for the
   * actual double-booking guarantee — see
   * `booking-links-repository.ts#createBooking`.
   */
  async function submitBooking(
    slug: string,
    rawInput: unknown,
    meta?: { correlationId?: string },
  ): Promise<BookingRecord> {
    const input = createBookingSchema.parse(rawInput)
    const found = await deps.store.findActiveBySlug(slug)
    if (!found) throw new BookingLinkNotFoundError(slug)
    const { bookingLink, rules } = found
    const workspaceTimezone = await deps.store.getWorkspaceTimezone(
      str(bookingLink, "workspaceId") ?? "",
    )
    const startAt = new Date(input.startAt)
    if (Number.isNaN(startAt.getTime())) throw new BookingSlotUnavailableError()
    const durationMinutes = num(bookingLink, "durationMinutes")
    const endAt = new Date(startAt.getTime() + durationMinutes * 60_000)

    const windowFrom = new Date(startAt.getTime() - 86_400_000)
    const windowTo = new Date(endAt.getTime() + 86_400_000)
    const busy = await collectBusyIntervals(bookingLink, windowFrom, windowTo)
    const slotOpts = {
      rules: rules.map((r) => ({
        dayOfWeek: num(r, "dayOfWeek"),
        startMinute: num(r, "startMinute"),
        endMinute: num(r, "endMinute"),
      })),
      durationMinutes,
      bufferBeforeMinutes: num(bookingLink, "bufferBeforeMinutes"),
      bufferAfterMinutes: num(bookingLink, "bufferAfterMinutes"),
      minNoticeMinutes: num(bookingLink, "minNoticeMinutes"),
      maxDaysAhead: num(bookingLink, "maxDaysAhead", 30),
      workspaceTimezone,
      rangeFromUtc: windowFrom,
      rangeToUtc: windowTo,
      busy,
    }
    if (!isBookableSlot(slotOpts, startAt)) throw new BookingSlotUnavailableError()

    // Two visitors can pass the check above at the same moment. The database
    // decides: this insert either wins the slot or rejects with
    // BOOKING_SLOT_TAKEN (see booking-links-repository.ts).
    const booking = await deps.store.createBooking(
      str(bookingLink, "workspaceId") ?? "",
      bookingLink.id,
      {
        startsAt: startAt,
        endsAt: endAt,
        inviteeName: input.inviteeName,
        inviteeEmail: input.inviteeEmail,
        inviteeTimezone: input.inviteeTimezone,
        notes: input.notes,
      },
    )

    // A confirmed booking creates its calendar event THROUGH the calendar
    // domain service (never a second event model), acting as the link
    // owner. If that fails, release the slot instead of leaving a
    // confirmed booking with no calendar event. If it is a later step that
    // fails, the meeting goes too: the visitor reads that it did not work.
    let confirmed: BookingRecord = booking
    try {
      const ctx = ownerCtx(bookingLink, meta?.correlationId)
      const calendarEvent = await deps.calendar.create(ctx, {
        title: `${str(bookingLink, "title") ?? "Booking"} — ${input.inviteeName}`,
        description: input.notes ?? undefined,
        location: str(bookingLink, "location") ?? undefined,
        startAt: startAt.toISOString(),
        endAt: endAt.toISOString(),
        ownerId: str(bookingLink, "ownerId"),
        attendees: [
          { email: input.inviteeEmail, name: input.inviteeName, responseStatus: "accepted" },
        ],
      })
      confirmed = { ...booking, calendarEventId: calendarEvent.id }
      await deps.store.attachCalendarEvent(
        str(bookingLink, "workspaceId") ?? "",
        booking.id,
        calendarEvent.id,
      )
      await deps.audit({
        workspaceId: str(bookingLink, "workspaceId") ?? "",
        action: "create",
        object: "booking",
        recordId: booking.id,
        after: booking,
        correlationId: meta?.correlationId,
        source: "user",
      })
    } catch (err) {
      await deps.store.cancelBooking(
        str(bookingLink, "workspaceId") ?? "",
        booking.id,
        "system: calendar event creation failed",
      )
      await cancelMeeting(bookingLink, confirmed, meta?.correlationId)
      throw err
    }
    // Announced outside the block above: from here on the booking stands, and
    // a listener that fails must not take the slot back. No actor, because
    // the visitor is not a member of the workspace.
    await emit(
      { workspaceId: bookingLink.workspaceId, correlationId: meta?.correlationId },
      {
        event: BookingEvents.Booked,
        entityType: "booking",
        entityId: confirmed.id,
        after: bookingState(confirmed, bookingLink),
      },
    )
    return confirmed
  }

  return {
    list,
    get,
    create,
    update,
    softDelete,
    restore,
    replaceRules,
    listBookings,
    cancelBooking,
    getPublicLink,
    getAvailability,
    submitBooking,
  }
}

export type BookingLinksService = ReturnType<typeof createBookingLinksService>

// ---------------------------------------------------------------------------
// Small local date helpers (invitee-local date string -> UTC instant). The
// actual wall-clock <-> UTC conversion is entirely `fromWorkspaceLocalParts`
// (reused from the calendar module); these just parse/step YYYY-MM-DD text.
// ---------------------------------------------------------------------------

function fromWorkspaceLocalMidnight(
  year: number | undefined,
  month: number | undefined,
  day: number | undefined,
  timeZone: string,
): Date {
  return fromWorkspaceLocalParts(
    { year: year ?? 1970, month: month ?? 1, day: day ?? 1, hour: 0, minute: 0 },
    timeZone,
  )
}

function addCalendarDay(isoDate: string): [number, number, number] {
  const [y, m, d] = isoDate.split("-").map(Number)
  const ms = Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1) + 86_400_000
  const dt = new Date(ms)
  return [dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate()]
}
