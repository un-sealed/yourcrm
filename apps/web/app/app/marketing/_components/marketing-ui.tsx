import Link from "next/link"
import { Skeleton, cn } from "@unsealed-crm/ui"
import { Icon } from "@/components/page"

/**
 * Marketing-local presentation helpers (docs/design/DASHBOARD-REDESIGN.md
 * §3–4): metric tiles, the delivery bar and route skeletons. Pure
 * presentation — no data fetching.
 */

export const MARKETING_ICONS = {
  campaign: (
    <>
      <path d="M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1z" />
      <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" />
    </>
  ),
  segment: (
    <>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3.5 19a5.5 5.5 0 0 1 11 0M16 11.2a3 3 0 0 0 0-5.9M18.5 19a5.2 5.2 0 0 0-2.4-4.3" />
    </>
  ),
  send: <path d="M22 2 11 13M22 2l-7 20-4-9-9-4z" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  draft: <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />,
  check: <path d="M20 6 9 17l-5-5" />,
}

/** KPI tile (spec §3): label + icon circle on top, light display value below. */
export function MetricTile({
  label,
  value,
  caption,
  icon,
  href,
  tone = "surface",
}: {
  label: string
  value: string
  caption: string
  icon: React.ReactNode
  href: string
  tone?: "surface" | "volt"
}) {
  const volt = tone === "volt"
  return (
    <Link
      href={href}
      className={cn(
        "group flex min-h-[156px] flex-col justify-between rounded-card p-5 shadow-card transition-transform",
        "hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong focus-visible:ring-offset-2 focus-visible:ring-offset-page",
        volt ? "bg-volt text-volt-ink" : "bg-surface-1 text-ink-primary",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <p className={cn("text-[14px] font-medium", volt ? "text-volt-ink" : "text-ink-secondary")}>
          {label}
        </p>
        <span
          className={cn(
            "flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors",
            volt
              ? "bg-volt-ink text-volt"
              : "bg-surface-2 text-ink-primary group-hover:bg-brand group-hover:text-surface-1",
          )}
        >
          <Icon className="h-[17px] w-[17px]">{icon}</Icon>
        </span>
      </div>
      <div>
        <p className="text-[34px] font-light leading-none tracking-[-0.03em]">{value}</p>
        <p className={cn("mt-3 text-[12px]", volt ? "text-volt-ink opacity-70" : "text-ink-muted")}>
          {caption}
        </p>
      </div>
    </Link>
  )
}

/**
 * Delivery progress: sent fill + failed fill over a hatched "not yet" remainder.
 * Every segment is labelled in the legend underneath — never colour alone.
 */
export function DeliveryBar({
  sent,
  failed,
  total,
  tone = "surface",
  label = "Delivery progress",
}: {
  sent: number
  failed: number
  total: number
  tone?: "surface" | "night"
  label?: string
}) {
  const night = tone === "night"
  const pct = (v: number) => (total <= 0 ? 0 : Math.min(100, (v / total) * 100))
  const sentPct = pct(sent)
  const failedPct = pct(failed)
  const done = Math.round(pct(sent + failed))
  return (
    <div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuenow={done}
        aria-valuemin={0}
        aria-valuemax={100}
        className={cn(
          "flex h-3 w-full gap-0.5 overflow-hidden rounded-pill",
          night ? "hatch-night bg-night-2" : "hatch bg-surface-2",
        )}
      >
        {sentPct > 0 ? (
          <span
            className={cn("h-full rounded-pill", night ? "bg-volt" : "bg-brand")}
            style={{ width: `max(4px, ${sentPct}%)` }}
          />
        ) : null}
        {failedPct > 0 ? (
          <span
            className="h-full rounded-pill bg-bad"
            style={{ width: `max(4px, ${failedPct}%)` }}
          />
        ) : null}
      </div>
      <ul
        className={cn(
          "mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-[12px]",
          night ? "text-night-ink-muted" : "text-ink-muted",
        )}
      >
        <li className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className={cn("h-2 w-2 rounded-full", night ? "bg-volt" : "bg-brand")}
          />
          <span
            className={cn(
              "font-semibold tabular-nums",
              night ? "text-night-ink" : "text-ink-primary",
            )}
          >
            {sent.toLocaleString()}
          </span>
          sent
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="h-2 w-2 rounded-full bg-bad" />
          <span
            className={cn(
              "font-semibold tabular-nums",
              night ? "text-night-ink" : "text-ink-primary",
            )}
          >
            {failed.toLocaleString()}
          </span>
          failed
        </li>
        <li className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className={cn(
              "h-2 w-3 rounded-full",
              night ? "hatch-night bg-night-2" : "hatch bg-surface-2",
            )}
          />
          <span
            className={cn(
              "font-semibold tabular-nums",
              night ? "text-night-ink" : "text-ink-primary",
            )}
          >
            {Math.max(0, total - sent - failed).toLocaleString()}
          </span>
          pending
        </li>
      </ul>
    </div>
  )
}

/** Header skeleton shared by the marketing route loaders. */
function HeaderSkeleton({ back = false, action = true }: { back?: boolean; action?: boolean }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 pb-5 pt-1">
      <div className="flex flex-col gap-2">
        {back ? <Skeleton className="mb-1 h-8 w-28 rounded-pill" /> : null}
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-10 w-48" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      {action ? <Skeleton className="h-11 w-36 rounded-pill" /> : null}
    </div>
  )
}

export function ListPageSkeleton({ label }: { label: string }) {
  return (
    <div className="mx-auto max-w-[1440px]" aria-busy="true" aria-label={label}>
      <HeaderSkeleton back />
      <Skeleton className="mb-4 h-16 w-full rounded-card" />
      <Skeleton className="h-[420px] w-full rounded-card" />
    </div>
  )
}

export function DetailPageSkeleton({ label }: { label: string }) {
  return (
    <div className="mx-auto flex max-w-[1440px] flex-col gap-4" aria-busy="true" aria-label={label}>
      <Skeleton className="h-8 w-28 rounded-pill" />
      <Skeleton className="h-[220px] w-full rounded-card" />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Skeleton className="h-[360px] rounded-card" />
        <Skeleton className="h-[360px] rounded-card" />
      </div>
    </div>
  )
}

export function OverviewSkeleton() {
  return (
    <div
      className="mx-auto max-w-[1440px]"
      aria-busy="true"
      aria-label="Loading marketing overview"
    >
      <HeaderSkeleton />
      <div className="grid gap-4 lg:grid-cols-12">
        <Skeleton className="h-[328px] rounded-card lg:col-span-5" />
        <div className="grid gap-4 sm:grid-cols-2 lg:col-span-7">
          <Skeleton className="h-[156px] rounded-card" />
          <Skeleton className="h-[156px] rounded-card" />
          <Skeleton className="h-[156px] rounded-card" />
          <Skeleton className="h-[156px] rounded-card" />
        </div>
        <Skeleton className="h-[280px] rounded-card lg:col-span-7" />
        <Skeleton className="h-[280px] rounded-card lg:col-span-5" />
      </div>
    </div>
  )
}
