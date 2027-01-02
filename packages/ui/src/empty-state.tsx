import * as React from "react"
import { cn } from "./utils"

export interface EmptyStateProps extends React.HTMLAttributes<HTMLDivElement> {
  icon?: React.ReactNode
  title: string
  description?: React.ReactNode
  action?: React.ReactNode
  className?: string
}

/** Centered empty-collection placeholder with optional icon and action slot. */
export const EmptyState = React.forwardRef<HTMLDivElement, EmptyStateProps>(function EmptyState(
  { icon, title, description, action, className, ...props },
  ref,
) {
  return (
    <div
      ref={ref}
      data-slot="empty-state"
      className={cn(
        "flex flex-col items-center justify-center gap-2 px-6 py-14 text-center",
        className,
      )}
      {...props}
    >
      <div
        className="mb-2 flex h-14 w-14 items-center justify-center rounded-full bg-volt text-volt-ink ring-8 ring-volt/20"
        aria-hidden="true"
      >
        {icon !== undefined && icon !== null ? (
          icon
        ) : (
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-6 w-6"
          >
            <path d="M22 12h-6l-2 3h-4l-2-3H2" />
            <path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" />
          </svg>
        )}
      </div>
      <p className="text-[15px] font-semibold text-ink-primary">{title}</p>
      {description !== undefined && description !== null ? (
        <div className="max-w-sm text-sm leading-relaxed text-ink-secondary">{description}</div>
      ) : null}
      {action !== undefined && action !== null ? <div className="mt-3">{action}</div> : null}
    </div>
  )
})
