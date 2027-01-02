import type { CalendarService } from "../calendar"
import type { ServiceContext } from "../index"
import type { AuditWriter, EventEmitter } from "../ports"

/**
 * Booking Links service ports (spec 48-booking-links, P0). Mirrors the
 * people module pattern (`../people/types.ts`) for the authenticated
 * management surface, plus a small public (no-actor) surface for the
 * unauthenticated availability/booking endpoints — same shape as
 * `../forms/types.ts` (`findPublicByToken` / `findPublishedById`).
 *
 * `@unsealed-crm/crm` has no database dependency, so the service never imports
 * `@unsealed-crm/database`. It depends on these structural ports instead; the API
 * layer adapts the drizzle repository (`booking-links-repository.ts`) and
 * `writeAudit` to them.
 *
 * A confirmed booking creates its calendar event *through the calendar
 * domain service* (`CalendarService`, imported from the sibling `../calendar`
 * module and injected as `BookingLinksServiceDeps.calendar`) rather than a
 * second event model or a second timezone helper — see `service.ts` for how
 * the acting context is derived (the link owner) so the permissioned
 * calendar service can be called from an unauthenticated public flow.
 */

/** Pass-through record: inputs are zod-validated, outputs flow to envelopes. */
export type BookingLinkRecord = Record<string, unknown> & {
  id: string
  workspaceId: string
}

export type BookingAvailabilityRuleRecord = Record<string, unknown> & {
  id: string
  bookingLinkId: string
}

export type BookingRecord = Record<string, unknown> & {
  id: string
  bookingLinkId: string
}

export type BookingLinkWithRules = {
  bookingLink: BookingLinkRecord
  rules: BookingAvailabilityRuleRecord[]
}

export type BookingLinkListQuery = {
  limit?: number
  cursor?: string
  order?: "asc" | "desc"
  query?: string
  status?: string
}

export type BookingLinkListResult = {
  data: BookingLinkRecord[]
  pagination: { nextCursor: string | null; limit: number }
}

export type BookingListQuery = {
  limit?: number
  cursor?: string
  order?: "asc" | "desc"
  status?: string
}

export type BookingListResult = {
  data: BookingRecord[]
  pagination: { nextCursor: string | null; limit: number }
}

/** A single bookable window, always UTC ISO instants — the wire truth. */
export type BookingSlot = {
  startAt: string
  endAt: string
}

/** A time the link's owner is taken: a booking or a calendar event. */
export type BookingBusyInterval = {
  startAt: Date
  endAt: Date
  /** Booked through the same link, so that link's buffers hold around it. */
  sameLink?: boolean
}

export type BookingAvailabilityRuleInput = {
  dayOfWeek: number
  startMinute: number
  endMinute: number
}

export type CreateBookingInput = {
  startsAt: string | Date
  endsAt: string | Date
  inviteeName: string
  inviteeEmail: string
  inviteeTimezone: string
  notes?: string | null
}

export type BookingLinksStore = {
  list(workspaceId: string, query: BookingLinkListQuery): Promise<BookingLinkListResult>
  findById(workspaceId: string, id: string): Promise<BookingLinkRecord | null>
  findWithRules(workspaceId: string, id: string): Promise<BookingLinkWithRules | null>
  /**
   * Public lookup, no workspace scope: active links whose owner is still an
   * active member. Nobody would turn up to a meeting with someone who left.
   */
  findActiveBySlug(slug: string): Promise<BookingLinkWithRules | null>
  create(
    workspaceId: string,
    input: Record<string, unknown>,
    actorId?: string,
  ): Promise<BookingLinkRecord>
  update(
    workspaceId: string,
    id: string,
    input: Record<string, unknown>,
    actorId?: string,
  ): Promise<BookingLinkRecord | null>
  softDelete(workspaceId: string, id: string, actorId?: string): Promise<void>
  restore(workspaceId: string, id: string): Promise<void>
  replaceRules(
    workspaceId: string,
    bookingLinkId: string,
    rules: BookingAvailabilityRuleInput[],
    actorId?: string,
  ): Promise<BookingAvailabilityRuleRecord[]>
  /** Those of the given people who are active members of the workspace right now. */
  findActiveMembers(workspaceId: string, userIds: string[]): Promise<Set<string>>
  /** `workspaces.timezone` (IANA name). Defaults to `"UTC"`. */
  getWorkspaceTimezone(workspaceId: string): Promise<string>
  listBookings(
    workspaceId: string,
    bookingLinkId: string,
    query: BookingListQuery,
  ): Promise<BookingListResult>
  /**
   * When the owner of a link is taken: confirmed bookings through any of
   * their links, and confirmed calendar events they run or take part in.
   * Times only — no title and nobody's details cross this boundary.
   */
  listBusyIntervals(
    workspaceId: string,
    link: { id: string; ownerId: string },
    fromUtc: Date,
    toUtc: Date,
  ): Promise<BookingBusyInterval[]>
  /**
   * Rejects with an error whose `code` is `"BOOKING_SLOT_TAKEN"` when the
   * owner already has a confirmed booking at that time, through this link or
   * another one. The database enforces it, not a check before the insert.
   */
  createBooking(
    workspaceId: string,
    bookingLinkId: string,
    input: CreateBookingInput,
  ): Promise<BookingRecord>
  findBookingById(workspaceId: string, id: string): Promise<BookingRecord | null>
  /**
   * Null when the booking is unknown or already cancelled. When several
   * requests cancel it at the same moment, only one of them gets the row.
   */
  cancelBooking(
    workspaceId: string,
    id: string,
    reason?: string | null,
    actorId?: string,
  ): Promise<BookingRecord | null>
  attachCalendarEvent(
    workspaceId: string,
    bookingId: string,
    calendarEventId: string,
  ): Promise<void>
}

/** Structural mirror of `WriteAuditInput` (no database import here). */
export type BookingLinkAuditInput = {
  workspaceId: string
  actorId?: string | null
  action: string
  object: string
  recordId?: string | null
  before?: unknown
  after?: unknown
  correlationId?: string | null
  source?: "user" | "automation" | "ai" | "integration" | "mcp"
}

export type BookingLinksServiceContext = ServiceContext

export type BookingLinksServiceDeps = {
  store: BookingLinksStore
  audit: AuditWriter<BookingLinkAuditInput>
  events?: EventEmitter
  /** The calendar domain service — a confirmed booking creates its event through it. */
  calendar: Pick<CalendarService, "create" | "get" | "update">
}
