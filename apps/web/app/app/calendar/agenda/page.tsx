"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { Badge, cn, DatePicker, EmptyState, ErrorState, Field, Skeleton } from "@unsealed-crm/ui"
import { ApiError, apiFetchRaw } from "@/lib/api-client"
import { useWorkspaceAccess } from "@/lib/use-me"
import { ActionLink, Card, PAGE_ICONS, PageHeader } from "@/components/page"
import { formatEventTime, localCalendarDateKey } from "../local-time"
import type { CalendarEvent, CalendarEventListResponse } from "../types"

function isoDateAt(dateOnly: string, endOfDay = false): string {
  return `${dateOnly}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`
}

function addDays(dateOnly: string, days: number): string {
  const d = new Date(`${dateOnly}T00:00:00.000Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function todayDateOnly(): string {
  return new Date().toISOString().slice(0, 10)
}

/** "Monday, 16 November" for a `"YYYY-MM-DD"` key (already in workspace time). */
function dayHeading(dateKey: string): string {
  return new Date(`${dateKey}T00:00:00.000Z`).toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  })
}

type DayGroup = { key: string; events: CalendarEvent[] }

function groupByDay(events: CalendarEvent[], timezone: string): DayGroup[] {
  const groups: DayGroup[] = []
  const index = new Map<string, DayGroup>()
  const sorted = [...events].sort((x, y) => x.startAt.localeCompare(y.startAt))
  for (const event of sorted) {
    const key = localCalendarDateKey(event.startAt, timezone)
    let group = index.get(key)
    if (!group) {
      group = { key, events: [] }
      index.set(key, group)
      groups.push(group)
    }
    group.events.push(event)
  }
  return groups
}

const MONTH_ICON = (
  <>
    <rect x="3" y="5" width="18" height="16" rx="3" />
    <path d="M3 10h18M8 3v4M16 3v4" />
  </>
)

/** Calendar agenda view: a date-ranged list of events grouped by day (list counterpart to the month grid). */
export default function CalendarAgendaPage() {
  const canCreate = useWorkspaceAccess().can("create")
  const searchParams = useSearchParams()
  const focusDate = searchParams.get("date")

  const [from, setFrom] = useState(() => focusDate ?? todayDateOnly())
  const [to, setTo] = useState(() => addDays(focusDate ?? todayDateOnly(), 30))
  const [events, setEvents] = useState<CalendarEvent[]>([])
  const [workspaceTimezone, setWorkspaceTimezone] = useState("UTC")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({
        from: isoDateAt(from),
        to: isoDateAt(to, true),
        limit: "200",
        order: "asc",
      })
      const res = await apiFetchRaw<CalendarEventListResponse>(
        `/api/v1/calendar-events?${qs.toString()}`,
      )
      setEvents(res.data)
      setWorkspaceTimezone(res.workspaceTimezone)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load calendar events.")
    } finally {
      setLoading(false)
    }
  }, [from, to])

  useEffect(() => {
    void load()
  }, [load])

  const groups = useMemo(() => groupByDay(events, workspaceTimezone), [events, workspaceTimezone])
  const todayKey = localCalendarDateKey(new Date().toISOString(), workspaceTimezone)

  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader
        eyebrow="Workspace"
        title="Agenda"
        count={loading || error !== null ? null : events.length}
        description={`Every event in the range, day by day (${workspaceTimezone}).`}
        actions={
          <>
            <ActionLink href="/app/calendar" variant="outline" icon={MONTH_ICON}>
              Month view
            </ActionLink>
            {canCreate ? (
              <ActionLink href="/app/calendar/new" icon={PAGE_ICONS.plus}>
                New event
              </ActionLink>
            ) : null}
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-end gap-3 rounded-card bg-surface-1 p-4 shadow-card">
        <Field label="From" htmlFor="agenda-from">
          <DatePicker
            id="agenda-from"
            value={from}
            onChange={(e) => setFrom(e.currentTarget.value)}
            className="w-44"
          />
        </Field>
        <Field label="To" htmlFor="agenda-to">
          <DatePicker
            id="agenda-to"
            value={to}
            onChange={(e) => setTo(e.currentTarget.value)}
            className="w-44"
          />
        </Field>
      </div>

      {error !== null ? (
        <Card>
          <ErrorState message={error} onRetry={() => void load()} />
        </Card>
      ) : loading ? (
        <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading agenda">
          <Skeleton className="h-[180px] w-full rounded-card" />
          <Skeleton className="h-[140px] w-full rounded-card" />
          <Skeleton className="h-[180px] w-full rounded-card" />
        </div>
      ) : groups.length === 0 ? (
        <Card>
          <EmptyState
            title="No events in this range"
            description="Adjust the date range or create a new event."
            action={
              canCreate ? (
                <ActionLink href="/app/calendar/new" icon={PAGE_ICONS.plus}>
                  New event
                </ActionLink>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <div className="flex flex-col gap-4">
          {groups.map((group) => (
            <Card key={group.key} aria-labelledby={`agenda-day-${group.key}`}>
              <div className="mb-4 flex items-center gap-3">
                <span
                  className={cn(
                    "flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[15px] font-semibold",
                    group.key === todayKey
                      ? "bg-volt text-volt-ink"
                      : "bg-surface-2 text-ink-primary",
                  )}
                  aria-hidden="true"
                >
                  {Number(group.key.slice(8, 10))}
                </span>
                <div className="min-w-0">
                  <h2
                    id={`agenda-day-${group.key}`}
                    className="text-[17px] font-semibold text-ink-primary"
                  >
                    {dayHeading(group.key)}
                  </h2>
                  <p className="text-[13px] text-ink-muted">
                    {group.key === todayKey ? "Today · " : ""}
                    {group.events.length === 1 ? "1 event" : `${group.events.length} events`}
                  </p>
                </div>
              </div>
              <ul className="flex flex-col gap-2">
                {group.events.map((event) => (
                  <li key={event.id}>
                    <Link
                      href={`/app/calendar/${event.id}`}
                      className="group flex flex-wrap items-center gap-x-4 gap-y-1 rounded-[16px] bg-surface-2 px-4 py-3 transition-colors hover:bg-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
                    >
                      <span className="w-24 shrink-0 text-[13px] font-semibold tabular-nums text-ink-secondary">
                        {event.allDay
                          ? "All day"
                          : `${formatEventTime(event.startAt, workspaceTimezone)}–${formatEventTime(
                              event.endAt,
                              workspaceTimezone,
                            )}`}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span
                          className={cn(
                            "block truncate text-sm font-semibold text-ink-primary group-hover:underline",
                            event.status === "cancelled" && "text-ink-muted line-through",
                          )}
                        >
                          {event.title}
                        </span>
                        {event.location ? (
                          <span className="block truncate text-[12px] text-ink-muted">
                            {event.location}
                          </span>
                        ) : null}
                      </span>
                      <Badge tone={event.status === "confirmed" ? "success" : "secondary"}>
                        {event.status}
                      </Badge>
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}
