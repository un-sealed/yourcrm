import * as React from "react"
import { cn } from "./utils"

export interface TimelineItem {
  id: string
  icon?: React.ReactNode
  actor?: string
  /** Human-readable timestamp label, e.g. "2h ago" or "Mar 4, 2026". */
  timestamp: string
  /** Machine-readable timestamp for the `<time>` element. */
  dateTime?: string
  body: React.ReactNode
}

export interface TimelineProps extends React.HTMLAttributes<HTMLOListElement> {
  items: TimelineItem[]
  className?: string
}

/** Ordered activity feed: icon, actor, timestamp, body slot per item. */
export const Timeline = React.forwardRef<HTMLOListElement, TimelineProps>(function Timeline(
  { items, className, ...props },
  ref,
) {
  return (
    <ol ref={ref} data-slot="timeline" className={cn("flex flex-col", className)} {...props}>
      {items.map((item, index) => {
        const isLast = index === items.length - 1
        return (
          <li
            key={item.id}
            data-slot="timeline-item"
            className={cn("relative flex gap-3.5", !isLast && "pb-6")}
          >
            <span aria-hidden="true" className="relative flex w-9 shrink-0 justify-center">
              {!isLast ? (
                <span className="absolute bottom-[-0.25rem] top-9 w-px bg-border" />
              ) : null}
              {item.icon !== undefined && item.icon !== null ? (
                <span className="z-10 flex h-9 w-9 items-center justify-center rounded-full bg-surface-2 text-ink-primary ring-4 ring-surface-1">
                  {item.icon}
                </span>
              ) : (
                <span className="z-10 mt-3 h-3 w-3 rounded-full bg-brand ring-4 ring-surface-1" />
              )}
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1 pt-1.5">
              <div className="flex flex-wrap items-baseline gap-x-2">
                {item.actor !== undefined ? (
                  <span className="text-sm font-semibold text-ink-primary">{item.actor}</span>
                ) : null}
                <time dateTime={item.dateTime} className="text-[12px] text-ink-muted">
                  {item.timestamp}
                </time>
              </div>
              <div className="text-sm leading-relaxed text-ink-secondary">{item.body}</div>
            </div>
          </li>
        )
      })}
    </ol>
  )
})
