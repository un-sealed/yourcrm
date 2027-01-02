"use client"

/**
 * Public booking page (spec 48-booking-links, P0) — unauthenticated, no
 * session. Mirrors the shape of the public login/signup pages: talks to the
 * API directly via `lib/api-client.ts`, no `@unsealed-crm/crm` import (the web
 * app never depends on domain packages — see `docs/architecture.md`).
 *
 * SAFETY: every response this page renders is a hand-built, public-safe DTO
 * from the API (`publicBookingLinkSchema` / `bookingSlotSchema` /
 * `publicBookingSchema`) — no owner email, no other invitee's details, no
 * calendar internals. See `apps/api/src/routes/modules/booking-links.ts`.
 */

import { useCallback, useEffect, useMemo, useState } from "react"
import { useParams } from "next/navigation"
import {
  Button,
  EmptyState,
  ErrorState,
  Field,
  Skeleton,
  TextArea,
  TextField,
  cn,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch, apiFetchRaw } from "@/lib/api-client"
import { fieldErrorOf } from "@/lib/field-errors"
import {
  addDays,
  browserTimezone,
  formatSlotLabel,
  todayInTimezone,
  type BookingSlot,
  type PublicBooking,
  type PublicBookingLink,
} from "../../app/booking-links/_components/model"
import { BrandMark } from "@/components/brand-mark"
import { Card, CardHeader } from "@/components/page"

const DAYS_PER_PAGE = 7

/**
 * Group slots by local day for the picker. `formatSlotLabel` renders
 * "Mon 05/12 · 10:00", so the day and time halves are split from it rather
 * than re-deriving dates here. Slots arrive in chronological order.
 */
function groupSlotsByDay(
  slots: BookingSlot[],
  timezone: string,
): { day: string; slots: { slot: BookingSlot; time: string; label: string }[] }[] {
  const groups: { day: string; slots: { slot: BookingSlot; time: string; label: string }[] }[] = []
  for (const slot of slots) {
    const label = formatSlotLabel(slot.startAt, timezone)
    const [day = label, time = label] = label.split(" · ")
    const last = groups[groups.length - 1]
    if (last && last.day === day) last.slots.push({ slot, time, label })
    else groups.push({ day, slots: [{ slot, time, label }] })
  }
  return groups
}

function PageFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-[1100px] flex-col gap-4 px-3 py-6 md:px-4 md:py-10">
      <div className="flex items-center gap-2.5 px-1">
        <BrandMark className="h-8 w-8" />
        <span className="text-[15px] font-semibold text-ink-primary">Unsealed CRM</span>
        <span className="text-[13px] text-ink-muted">· Scheduling</span>
      </div>
      {children}
    </div>
  )
}

export default function PublicBookingPage() {
  const params = useParams<{ slug: string }>()
  const slug = params.slug

  // Null when the browser or our server does not know the visitor's zone.
  const [visitorTimezone, setVisitorTimezone] = useState(browserTimezone)
  const [link, setLink] = useState<PublicBookingLink | null>(null)
  const [loadingLink, setLoadingLink] = useState(true)
  const [linkError, setLinkError] = useState<string | null>(null)

  const [daysAhead, setDaysAhead] = useState(0)
  const [slots, setSlots] = useState<BookingSlot[]>([])
  const [loadingSlots, setLoadingSlots] = useState(true)
  const [slotsError, setSlotsError] = useState<string | null>(null)
  const [selectedSlot, setSelectedSlot] = useState<BookingSlot | null>(null)
  const [slotNotice, setSlotNotice] = useState<string | null>(null)

  const [inviteeName, setInviteeName] = useState("")
  const [inviteeEmail, setInviteeEmail] = useState("")
  const [notes, setNotes] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [confirmed, setConfirmed] = useState<PublicBooking | null>(null)

  // Times in the host's zone beat no times at all, and the page says so.
  const timezone = visitorTimezone ?? link?.workspaceTimezone ?? "UTC"
  const rangeStart = addDays(todayInTimezone(timezone), daysAhead)
  const rangeEnd = useMemo(() => addDays(rangeStart, DAYS_PER_PAGE - 1), [rangeStart])

  const loadLink = useCallback(async () => {
    setLoadingLink(true)
    setLinkError(null)
    try {
      const data = await apiFetch<PublicBookingLink>(`/api/v1/booking-links/public/${slug}`)
      setLink(data)
    } catch (err) {
      setLinkError(
        err instanceof ApiError && err.status === 404
          ? "This booking page does not exist or is no longer accepting bookings."
          : err instanceof ApiError
            ? err.message
            : "Could not load this booking page.",
      )
    } finally {
      setLoadingLink(false)
    }
  }, [slug])

  const loadSlots = useCallback(async () => {
    setLoadingSlots(true)
    setSlotsError(null)
    try {
      const qs = new URLSearchParams({ from: rangeStart, to: rangeEnd, timezone })
      const res = await apiFetchRaw<{ data: BookingSlot[] }>(
        `/api/v1/booking-links/public/${slug}/availability?${qs.toString()}`,
      )
      setSlots(res.data)
    } catch (err) {
      // A browser can know a zone that our server does not.
      if (visitorTimezone !== null && fieldErrorOf(err, "timezone") !== undefined) {
        setVisitorTimezone(null)
        return
      }
      setSlotsError(err instanceof ApiError ? err.message : "Could not load available times.")
    } finally {
      setLoadingSlots(false)
    }
  }, [slug, rangeStart, rangeEnd, timezone, visitorTimezone])

  useEffect(() => {
    void loadLink()
  }, [loadLink])

  useEffect(() => {
    if (link) void loadSlots()
  }, [link, loadSlots])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedSlot) {
      setSubmitError("Choose a time first.")
      return
    }
    if (inviteeName.trim() === "" || inviteeEmail.trim() === "") {
      setSubmitError("Name and email are required.")
      return
    }
    setSubmitError(null)
    setSubmitting(true)
    try {
      const booking = await apiFetch<PublicBooking>(`/api/v1/booking-links/public/${slug}/book`, {
        method: "POST",
        body: {
          startAt: selectedSlot.startAt,
          inviteeName: inviteeName.trim(),
          inviteeEmail: inviteeEmail.trim(),
          inviteeTimezone: timezone,
          ...(notes.trim() === "" ? {} : { notes: notes.trim() }),
        },
      })
      setConfirmed(booking)
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === "CONFLICT" || err.code === "BOOKING_SLOT_UNAVAILABLE")
      ) {
        // The form goes away with its time, so this is said above the times.
        setSlotNotice("Sorry, this time was just taken. Please pick another one.")
        setSelectedSlot(null)
        void loadSlots()
      } else {
        setSubmitError(err instanceof ApiError ? err.message : "Could not confirm the booking.")
      }
    } finally {
      setSubmitting(false)
    }
  }

  if (loadingLink) {
    return (
      <PageFrame>
        <div className="grid gap-4 lg:grid-cols-[380px_minmax(0,1fr)]" aria-busy="true">
          <Skeleton className="h-[320px] rounded-card" />
          <Skeleton className="h-[420px] rounded-card" />
        </div>
      </PageFrame>
    )
  }

  if (linkError !== null || link === null) {
    return (
      <PageFrame>
        <Card className="mx-auto w-full max-w-lg">
          <ErrorState
            message={linkError ?? "This booking page is unavailable."}
            onRetry={() => void loadLink()}
          />
        </Card>
      </PageFrame>
    )
  }

  if (confirmed) {
    return (
      <PageFrame>
        <section className="relative mx-auto w-full max-w-lg overflow-hidden rounded-card bg-night px-6 py-12 text-center text-night-ink ring-1 ring-inset ring-night-border">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-40 left-1/2 h-72 w-[28rem] -translate-x-1/2 rounded-full bg-volt opacity-25 blur-3xl"
          />
          <span
            aria-hidden="true"
            className="relative mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-volt text-xl font-bold text-volt-ink"
          >
            ✓
          </span>
          <h1 className="relative mt-5 text-[34px] font-light tracking-[-0.035em]">
            You&apos;re booked!
          </h1>
          <p className="relative mt-3 text-[17px] text-night-ink">
            {formatSlotLabel(confirmed.startsAt, timezone)} ({timezone})
          </p>
          <p className="relative mt-2 text-sm text-night-ink-muted">
            Please add it to your calendar. You will not get a separate email.
          </p>
        </section>
      </PageFrame>
    )
  }

  const dayGroups = groupSlotsByDay(slots, timezone)

  return (
    <PageFrame>
      <div className="grid items-start gap-4 lg:grid-cols-[380px_minmax(0,1fr)]">
        <section className="relative overflow-hidden rounded-card bg-night p-6 text-night-ink ring-1 ring-inset ring-night-border md:p-7 lg:sticky lg:top-6">
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-40 -left-16 h-72 w-[26rem] rounded-full bg-volt opacity-25 blur-3xl"
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full border border-white/[0.06]"
          />
          <p className="relative flex items-center gap-2 text-[13px] text-night-ink-muted">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-volt" />
            Book a meeting
          </p>
          <h1 className="relative mt-4 text-[32px] font-light leading-[1.1] tracking-[-0.035em] md:text-[38px]">
            {link.title}
          </h1>
          {link.description ? (
            <p className="relative mt-3 text-[15px] leading-relaxed text-night-ink-muted">
              {link.description}
            </p>
          ) : null}
          <ul className="relative mt-6 flex flex-wrap gap-2 text-[12px] font-semibold">
            <li className="rounded-pill border border-night-border bg-night-2 px-3 py-1.5">
              {link.durationMinutes} minutes
            </li>
            {link.location ? (
              <li className="rounded-pill border border-night-border bg-night-2 px-3 py-1.5">
                {link.location}
              </li>
            ) : null}
            <li className="rounded-pill border border-night-border bg-night-2 px-3 py-1.5 text-night-ink-muted">
              {timezone}
            </li>
          </ul>
        </section>

        <div className="flex min-w-0 flex-col gap-4">
          <Card aria-label="Choose a time">
            <CardHeader
              title={
                <>
                  Pick a time <span className="font-normal text-ink-muted">({timezone})</span>
                </>
              }
              subtitle={
                visitorTimezone !== null
                  ? "Times are shown in your timezone."
                  : "We could not tell your timezone, so times are shown in the host's."
              }
              action={
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={daysAhead === 0}
                    onClick={() => setDaysAhead((days) => days - DAYS_PER_PAGE)}
                  >
                    ← Earlier
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setDaysAhead((days) => days + DAYS_PER_PAGE)}
                  >
                    Later →
                  </Button>
                </div>
              }
            />

            {slotNotice !== null ? (
              <p role="alert" className="mb-4 text-sm font-medium text-bad">
                {slotNotice}
              </p>
            ) : null}
            {slotsError !== null ? (
              <ErrorState message={slotsError} onRetry={() => void loadSlots()} />
            ) : loadingSlots ? (
              <div
                className="flex flex-col gap-5"
                aria-busy="true"
                aria-label="Loading available times"
              >
                {[0, 1].map((g) => (
                  <div key={g} className="flex flex-col gap-2.5">
                    <Skeleton className="h-4 w-28" />
                    <div className="flex flex-wrap gap-2">
                      {[0, 1, 2, 3].map((i) => (
                        <Skeleton key={i} className="h-10 w-20 rounded-pill" />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            ) : slots.length === 0 ? (
              <EmptyState
                title="No times available"
                description="Try a later week."
                action={
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setDaysAhead((days) => days + DAYS_PER_PAGE)}
                  >
                    Later →
                  </Button>
                }
              />
            ) : (
              <div className="flex flex-col gap-5">
                {dayGroups.map((group) => (
                  <div key={group.day} role="group" aria-label={group.day}>
                    <p className="mb-2.5 text-[13px] font-semibold text-ink-secondary">
                      {group.day}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {group.slots.map(({ slot, time, label }) => {
                        const selected = selectedSlot?.startAt === slot.startAt
                        return (
                          <button
                            key={slot.startAt}
                            type="button"
                            aria-label={label}
                            aria-pressed={selected}
                            onClick={() => {
                              setSelectedSlot(slot)
                              setSlotNotice(null)
                              setSubmitError(null)
                            }}
                            className={cn(
                              "inline-flex h-10 min-w-[84px] items-center justify-center rounded-pill px-4 text-sm font-semibold tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong focus-visible:ring-offset-2 focus-visible:ring-offset-surface-1",
                              selected
                                ? "bg-volt text-volt-ink"
                                : "bg-surface-2 text-ink-primary hover:bg-border",
                            )}
                          >
                            {time}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {selectedSlot ? (
            <Card as="div">
              <form onSubmit={submit} className="flex flex-col gap-4">
                <CardHeader
                  className="mb-1"
                  title={`Confirm ${formatSlotLabel(selectedSlot.startAt, timezone)}`}
                  subtitle={`${link.durationMinutes} minutes · ${timezone}`}
                />
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Your name" htmlFor="invitee-name" required>
                    <TextField
                      id="invitee-name"
                      value={inviteeName}
                      onChange={(e) => setInviteeName(e.currentTarget.value)}
                      required
                    />
                  </Field>
                  <Field label="Email" htmlFor="invitee-email" required>
                    <TextField
                      id="invitee-email"
                      type="email"
                      value={inviteeEmail}
                      onChange={(e) => setInviteeEmail(e.currentTarget.value)}
                      required
                    />
                  </Field>
                </div>
                <Field label="Anything we should know?" htmlFor="invitee-notes">
                  <TextArea
                    id="invitee-notes"
                    value={notes}
                    onChange={(e) => setNotes(e.currentTarget.value)}
                  />
                </Field>
                {submitError !== null ? (
                  <p role="alert" className="text-sm font-medium text-bad">
                    {submitError}
                  </p>
                ) : null}
                <div className="flex justify-end gap-2 border-t border-border pt-4">
                  <Button type="button" variant="ghost" onClick={() => setSelectedSlot(null)}>
                    Back
                  </Button>
                  <Button type="submit" disabled={submitting}>
                    {submitting ? "Booking…" : "Confirm booking"}
                  </Button>
                </div>
              </form>
            </Card>
          ) : null}
        </div>
      </div>
    </PageFrame>
  )
}
