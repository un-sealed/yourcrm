"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { Button, EmptyState, ErrorState, Skeleton } from "@unsealed-crm/ui"
import { ApiError, apiFetchRaw } from "@/lib/api-client"
import { useWorkspaceAccess } from "@/lib/use-me"
import { ActionLink, Card, CardHeader, Icon, PAGE_ICONS, PageHeader } from "@/components/page"
import {
  buildMonthGrid,
  isInMonth,
  monthLabel,
  monthRangeUtcPadded,
  shiftMonth,
} from "./calendar-math"
import { formatEventDateTime, formatEventTime, localCalendarDateKey } from "./local-time"
import { MonthGrid, type MonthGridEvent } from "./month-grid"
import type { CalendarEvent, CalendarEventListResponse } from "./types"

function todayParts(): { year: number; month: number } {
  const now = new Date()
  return { year: now.getUTCFullYear(), month: now.getUTCMonth() }
}

const AGENDA_ICON = <path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01" />

/** Calendar month view: default landing page for `/app/calendar`. */
export default function CalendarMonthPage() {
  const canCreate = useWorkspaceAccess().can("create")
  const initial = todayParts()
  const [year, setYear] = useState(initial.year)
  const [month, setMonth] = useState(initial.month)
  const [events, setEvents] = useState<CalendarEvent[]>([])
  const [workspaceTimezone, setWorkspaceTimezone] = useState("UTC")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const gridKeys = useMemo(() => buildMonthGrid(year, month), [year, month])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const { from, to } = monthRangeUtcPadded(year, month)
      const qs = new URLSearchParams({ from, to, limit: "200" })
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
  }, [year, month])

  useEffect(() => {
    void load()
  }, [load])

  const eventsByDate = useMemo(() => {
    const map: Record<string, MonthGridEvent[]> = {}
    for (const event of events) {
      const key = localCalendarDateKey(event.startAt, workspaceTimezone)
      const bucket = (map[key] ??= [])
      bucket.push({
        id: event.id,
        title: event.title,
        allDay: event.allDay,
        time: event.allDay ? null : formatEventTime(event.startAt, workspaceTimezone),
      })
    }
    for (const bucket of Object.values(map)) {
      bucket.sort((a, b) => (a.time ?? "").localeCompare(b.time ?? ""))
    }
    return map
  }, [events, workspaceTimezone])

  const todayKey = useMemo(
    () => localCalendarDateKey(new Date().toISOString(), workspaceTimezone),
    [workspaceTimezone],
  )

  const monthEventCount = useMemo(
    () =>
      events.filter((e) =>
        isInMonth(localCalendarDateKey(e.startAt, workspaceTimezone), year, month),
      ).length,
    [events, workspaceTimezone, year, month],
  )

  const upcoming = useMemo(() => {
    const now = Date.now()
    return events
      .filter((e) => e.status !== "cancelled" && new Date(e.endAt).getTime() >= now)
      .sort((a, b) => a.startAt.localeCompare(b.startAt))
      .slice(0, 5)
  }, [events])

  const goToday = () => {
    const t = todayParts()
    setYear(t.year)
    setMonth(t.month)
  }

  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader
        eyebrow="Workspace"
        title="Calendar"
        description="Meetings, calls and deadlines, in your workspace timezone."
        actions={
          <>
            <ActionLink href="/app/calendar/agenda" variant="outline" icon={AGENDA_ICON}>
              Agenda
            </ActionLink>
            {canCreate ? (
              <ActionLink href="/app/calendar/new" icon={PAGE_ICONS.plus}>
                New event
              </ActionLink>
            ) : null}
          </>
        }
      />

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Card className="min-w-0">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[24px] font-light tracking-[-0.03em] text-ink-primary">
              {monthLabel(year, month)}
            </h2>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="secondary"
                size="icon"
                aria-label="Previous month"
                onClick={() => {
                  const next = shiftMonth(year, month, -1)
                  setYear(next.year)
                  setMonth(next.month)
                }}
              >
                <Icon className="h-4 w-4">{PAGE_ICONS.back}</Icon>
              </Button>
              <Button type="button" variant="secondary" onClick={goToday}>
                Today
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="icon"
                aria-label="Next month"
                onClick={() => {
                  const next = shiftMonth(year, month, 1)
                  setYear(next.year)
                  setMonth(next.month)
                }}
              >
                <Icon className="h-4 w-4">{PAGE_ICONS.arrowRight}</Icon>
              </Button>
            </div>
          </div>

          {error !== null ? (
            <ErrorState message={error} onRetry={() => void load()} />
          ) : loading ? (
            <div className="flex flex-col gap-2" aria-busy="true" aria-label="Loading calendar">
              <Skeleton className="h-6 w-full rounded-pill" />
              <Skeleton className="h-[560px] w-full rounded-[16px]" />
            </div>
          ) : events.length === 0 ? (
            <EmptyState
              title="No events this month"
              description="Create your first calendar event to get started."
              action={
                canCreate ? (
                  <ActionLink href="/app/calendar/new" icon={PAGE_ICONS.plus}>
                    New event
                  </ActionLink>
                ) : undefined
              }
            />
          ) : (
            <MonthGrid
              year={year}
              month={month}
              gridKeys={gridKeys}
              eventsByDate={eventsByDate}
              todayKey={todayKey}
            />
          )}
        </Card>

        <div className="flex min-w-0 flex-col gap-4">
          <section
            aria-labelledby="calendar-month-summary"
            className="relative overflow-hidden rounded-card bg-night p-6 text-night-ink shadow-card"
          >
            <p id="calendar-month-summary" className="text-[14px] font-medium text-night-ink-muted">
              {monthLabel(year, month)}
            </p>
            <p className="mt-6 text-[48px] font-light leading-none tracking-[-0.03em]">
              {loading ? "—" : monthEventCount}
            </p>
            <p className="mt-2 text-[13px] text-night-ink-muted">
              {monthEventCount === 1 ? "event this month" : "events this month"}
            </p>
            <p className="mt-5 text-[12px] text-night-ink-muted">
              Times in <span className="font-semibold text-night-ink">{workspaceTimezone}</span>
            </p>
          </section>

          <Card aria-labelledby="calendar-coming-up">
            <CardHeader id="calendar-coming-up" title="Coming up" />
            {loading ? (
              <div className="flex flex-col gap-2" aria-hidden="true">
                <Skeleton className="h-14 w-full rounded-[16px]" />
                <Skeleton className="h-14 w-full rounded-[16px]" />
                <Skeleton className="h-14 w-full rounded-[16px]" />
              </div>
            ) : upcoming.length === 0 ? (
              <p className="text-sm text-ink-muted">Nothing else scheduled in this view.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {upcoming.map((event) => (
                  <li key={event.id}>
                    <Link
                      href={`/app/calendar/${event.id}`}
                      className="flex items-center gap-3 rounded-[16px] bg-surface-2 p-3 transition-colors hover:bg-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface-1 text-ink-primary">
                        <Icon className="h-4 w-4">
                          <rect x="3" y="5" width="18" height="16" rx="3" />
                          <path d="M3 10h18M8 3v4M16 3v4" />
                        </Icon>
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-ink-primary">
                          {event.title}
                        </span>
                        <span className="block text-[12px] tabular-nums text-ink-muted">
                          {event.allDay
                            ? `${formatEventDateTime(event.startAt, workspaceTimezone).slice(0, 10)} · All day`
                            : formatEventDateTime(event.startAt, workspaceTimezone)}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  )
}
