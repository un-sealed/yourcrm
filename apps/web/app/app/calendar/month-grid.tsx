import Link from "next/link"
import { Tooltip, cn } from "@unsealed-crm/ui"
import { dayOfKey, isInMonth } from "./calendar-math"

export type MonthGridEvent = {
  id: string
  title: string
  allDay: boolean
  /** `"HH:mm"` in the workspace timezone, or `null` for all-day events. */
  time: string | null
}

export type MonthGridProps = {
  year: number
  month: number
  /** 42 `"YYYY-MM-DD"` keys from `buildMonthGrid`. */
  gridKeys: string[]
  /** Events bucketed by workspace-local calendar day (`localCalendarDateKey`). */
  eventsByDate: Record<string, MonthGridEvent[]>
  /** Workspace-local `"YYYY-MM-DD"` for today's highlight, or `null`. */
  todayKey: string | null
  maxEventsPerCell?: number
}

const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

/**
 * Month-grid layout — the one UI primitive this module builds itself (no
 * `@unsealed-crm/ui` component covers a calendar grid). "Ink & Volt": white
 * day cells on hairlines inside the page card, today as a volt disc, events
 * as small pills.
 *
 * Pure presentation: date-key -> events bucketing happens in the page
 * component using `localCalendarDateKey`, so this component never touches
 * `Date` math beyond what `./calendar-math` already resolved into keys.
 */
export function MonthGrid({
  year,
  month,
  gridKeys,
  eventsByDate,
  todayKey,
  maxEventsPerCell = 3,
}: MonthGridProps) {
  return (
    <div className="overflow-x-auto">
      <div className="min-w-[640px]">
        <div className="mb-2 grid grid-cols-7 gap-1" role="row">
          {WEEKDAY_LABELS.map((label) => (
            <div
              key={label}
              role="columnheader"
              className="px-2.5 py-1 text-[12px] font-semibold uppercase tracking-wide text-ink-muted"
            >
              {label}
            </div>
          ))}
        </div>
        <div
          className="grid grid-cols-7 grid-rows-6 gap-px overflow-hidden rounded-[16px] border border-border bg-border"
          role="grid"
          aria-label="Month"
        >
          {gridKeys.map((key) => {
            const inMonth = isInMonth(key, year, month)
            const events = eventsByDate[key] ?? []
            const visible = events.slice(0, maxEventsPerCell)
            const overflow = events.length - visible.length
            const isToday = key === todayKey
            return (
              <div
                key={key}
                role="gridcell"
                aria-current={isToday ? "date" : undefined}
                className={cn(
                  "flex min-h-[112px] flex-col gap-1.5 p-2",
                  inMonth ? "bg-surface-1" : "bg-surface-2",
                )}
              >
                <span
                  className={cn(
                    "flex h-7 w-7 items-center justify-center self-start rounded-full text-[13px] font-semibold",
                    isToday
                      ? "bg-volt text-volt-ink"
                      : inMonth
                        ? "text-ink-primary"
                        : "text-ink-muted",
                  )}
                >
                  {dayOfKey(key)}
                </span>
                <div className="flex min-w-0 flex-col gap-1">
                  {visible.map((event) => (
                    <Tooltip
                      key={event.id}
                      heading={event.title}
                      content={event.allDay ? "All day" : event.time}
                    >
                      <Link
                        href={`/app/calendar/${event.id}`}
                        className={cn(
                          "flex min-w-0 items-center gap-1.5 rounded-pill px-2 py-0.5 text-[12px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong",
                          event.allDay
                            ? "bg-brand text-surface-1 hover:bg-brand-hover"
                            : "bg-surface-2 text-ink-primary hover:bg-border",
                        )}
                      >
                        {event.allDay ? null : (
                          <span className="shrink-0 tabular-nums text-ink-muted">{event.time}</span>
                        )}{" "}
                        <span className="truncate">{event.title}</span>
                      </Link>
                    </Tooltip>
                  ))}
                  {overflow > 0 ? (
                    <Link
                      href={`/app/calendar/agenda?date=${key}`}
                      className="px-2 text-[12px] font-semibold text-ink-secondary hover:text-ink-primary hover:underline"
                    >
                      +{overflow} more
                    </Link>
                  ) : null}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
