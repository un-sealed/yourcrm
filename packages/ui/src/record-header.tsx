import * as React from "react"
import { Avatar } from "./avatar"
import { Badge, type BadgeTone } from "./badge"
import { cn } from "./utils"

export interface RecordHeaderStatus {
  label: string
  tone?: BadgeTone
}

export interface RecordHeaderOwner {
  name: string
  src?: string
}

export interface RecordHeaderProps extends Omit<React.HTMLAttributes<HTMLElement>, "title"> {
  title: React.ReactNode
  subtitle?: React.ReactNode
  status?: RecordHeaderStatus
  owner?: RecordHeaderOwner
  actions?: React.ReactNode
  className?: string
}

/** Title block for record pages: title, subtitle, status badge, owner, actions. */
export const RecordHeader = React.forwardRef<HTMLElement, RecordHeaderProps>(function RecordHeader(
  { title, subtitle, status, owner, actions, className, ...props },
  ref,
) {
  return (
    <header
      ref={ref}
      data-slot="record-header"
      className={cn("flex flex-wrap items-start justify-between gap-4", className)}
      {...props}
    >
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="min-w-0 break-words text-[28px] font-semibold leading-tight tracking-[-0.025em] text-ink-primary md:text-[32px]">
            {title}
          </h1>
          {status !== undefined ? (
            <Badge tone={status.tone ?? "secondary"}>{status.label}</Badge>
          ) : null}
        </div>
        {subtitle !== undefined && subtitle !== null ? (
          <p className="text-[15px] text-ink-secondary">{subtitle}</p>
        ) : null}
        {owner !== undefined ? (
          <p className="inline-flex w-fit items-center gap-2 rounded-pill bg-surface-1 py-1 pl-1 pr-3 text-[12px] text-ink-secondary shadow-card">
            <Avatar name={owner.name} src={owner.src} size="sm" />
            <span>
              Owner: <span className="font-semibold text-ink-primary">{owner.name}</span>
            </span>
          </p>
        ) : null}
      </div>
      {actions !== undefined && actions !== null ? (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      ) : null}
    </header>
  )
})
