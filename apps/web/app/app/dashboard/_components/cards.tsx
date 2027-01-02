import Link from "next/link"
import { cn } from "@unsealed-crm/ui"
import type { DeltaChip } from "./format"

/**
 * Dashboard surfaces — "Ink & Volt" (docs/design/DASHBOARD-REDESIGN.md §3).
 * Three card tones: `surface` (white, the default), `volt` (the one accent
 * tile per row, ink text) and `night` (the hero). Cards are the only
 * grouping primitive: no card-in-card borders.
 */

export { Card, CardHeader } from "@/components/page"

export function Icon({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className ?? "h-[18px] w-[18px]"}
    >
      {children}
    </svg>
  )
}

export const ICONS = {
  arrowRight: <path d="M5 12h14M13 6l6 6-6 6" />,
  arrowUpRight: <path d="M7 17 17 7M8 7h9v9" />,
  won: <path d="M20 6 9 17l-5-5" />,
  money: (
    <>
      <rect x="2.5" y="6" width="19" height="12" rx="3" />
      <circle cx="12" cy="12" r="2.5" />
    </>
  ),
  contacts: (
    <>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3.5 19a5.5 5.5 0 0 1 11 0M16 11.2a3 3 0 0 0 0-5.9M18.5 19a5.2 5.2 0 0 0-2.4-4.3" />
    </>
  ),
  activity: <path d="M3 12h4l3 7 4-14 3 7h4" />,
  person: (
    <>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 20a7 7 0 0 1 14 0M19 4v4M17 6h4" />
    </>
  ),
  note: (
    <>
      <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
      <path d="M14 3v6h6M8 13h8M8 17h5" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="3" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </>
  ),
  spark: (
    <path d="M12 3v4M12 17v4M3 12h4M17 12h4M6.3 6.3l2.5 2.5M15.2 15.2l2.5 2.5M6.3 17.7l2.5-2.5M15.2 8.8l2.5-2.5" />
  ),
}

/** Delta chip. Direction is carried by the arrow glyph, never by colour alone. */
export function DeltaPill({
  delta,
  tone = "surface",
}: {
  delta: DeltaChip
  tone?: "surface" | "volt" | "night"
}) {
  const glyph = delta.direction === "up" ? "↑" : delta.direction === "down" ? "↓" : "→"
  const label =
    delta.direction === "up"
      ? `up ${delta.text}`
      : delta.direction === "down"
        ? `down ${delta.text}`
        : "no change"
  return (
    <span
      aria-label={label}
      className={cn(
        "inline-flex h-6 items-center gap-1 rounded-pill px-2 text-[12px] font-semibold tabular-nums",
        tone === "volt" && "bg-volt-ink text-volt",
        tone === "night" && "bg-white/10 text-night-ink",
        tone === "surface" &&
          (delta.direction === "up"
            ? "bg-good-soft text-good"
            : delta.direction === "down"
              ? "bg-bad-soft text-bad"
              : "bg-surface-2 text-ink-secondary"),
      )}
    >
      <span aria-hidden="true">{glyph}</span>
      {delta.direction === "flat" ? delta.text : <span aria-hidden="true">{delta.text}</span>}
    </span>
  )
}

export function KpiTile({
  label,
  value,
  delta,
  caption,
  icon,
  href,
  tone = "surface",
}: {
  label: string
  value: string
  delta: DeltaChip | null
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
              ? "bg-volt-ink/10 text-volt-ink"
              : "bg-surface-2 text-ink-primary group-hover:bg-brand group-hover:text-surface-1",
          )}
        >
          <Icon className="h-[17px] w-[17px]">{icon}</Icon>
        </span>
      </div>
      <div>
        <p className="text-[34px] font-light leading-none tracking-[-0.03em]">{value}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {delta ? <DeltaPill delta={delta} tone={volt ? "volt" : "surface"} /> : null}
          <span className={cn("text-[12px]", volt ? "text-volt-ink/70" : "text-ink-muted")}>
            {caption}
          </span>
        </div>
      </div>
    </Link>
  )
}

/**
 * The hero: open pipeline on the night surface, with the share of pipeline
 * converted as a volt bar over a hatched remainder.
 */
export function PipelineHero({
  value,
  currency,
  wonValue,
  totalValue,
  attained,
}: {
  value: string
  currency: string
  wonValue: string
  totalValue: string
  attained: number
}) {
  const pct = Math.round(Math.min(1, Math.max(0, attained)) * 100)
  return (
    <section
      aria-labelledby="hero-title"
      className="relative flex min-h-[328px] flex-col overflow-hidden rounded-card bg-night p-6 text-night-ink ring-1 ring-inset ring-night-border md:p-7"
    >
      {/* Volt light pooling under the card — decorative. */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-40 -left-16 h-80 w-[28rem] rounded-full bg-volt/25 blur-3xl"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -right-20 -top-24 h-64 w-64 rounded-full border border-white/[0.06]"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -right-8 -top-12 h-40 w-40 rounded-full border border-white/[0.06]"
      />

      <div className="relative flex items-center justify-between gap-3">
        <p id="hero-title" className="flex items-center gap-2 text-[14px] text-night-ink-muted">
          <span aria-hidden="true" className="h-2 w-2 rounded-full bg-volt" />
          Open pipeline
        </p>
        <span className="rounded-pill border border-night-border bg-night-2 px-2.5 py-1 text-[11px] font-semibold tracking-wide text-night-ink">
          {currency}
        </span>
      </div>

      <p className="relative mt-4 text-[44px] font-light leading-none tracking-[-0.035em] md:text-[54px]">
        {value}
      </p>
      <p className="relative mt-2 text-[13px] text-night-ink-muted">
        Value of every deal that is still open
      </p>

      <div className="relative mt-auto pt-7">
        <div className="flex items-baseline justify-between gap-3 text-[13px]">
          <span className="text-night-ink-muted">Converted in the last 30 days</span>
          <span className="font-semibold tabular-nums">{pct}%</span>
        </div>
        <div
          role="progressbar"
          aria-label="Share of pipeline converted to won"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          className="hatch-night mt-2.5 flex h-3 w-full overflow-hidden rounded-pill bg-night-2"
        >
          <span
            className="h-full rounded-pill bg-volt"
            style={{ width: `${Math.max(pct, pct > 0 ? 2 : 0)}%` }}
          />
        </div>
        <div className="mt-2 flex justify-between gap-3 text-[12px] text-night-ink-muted">
          <span>
            <span className="font-semibold text-night-ink">{wonValue}</span> won
          </span>
          <span>of {totalValue} open + won</span>
        </div>

        <div className="mt-6 flex flex-wrap gap-2.5">
          <Link
            href="/app/deals"
            className="inline-flex h-11 items-center gap-2 rounded-pill bg-volt px-5 text-sm font-semibold text-volt-ink transition-colors hover:bg-volt-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-volt focus-visible:ring-offset-2 focus-visible:ring-offset-night"
          >
            View pipeline
            <Icon className="h-4 w-4">{ICONS.arrowRight}</Icon>
          </Link>
          <Link
            href="/app/reports"
            className="inline-flex h-11 items-center gap-2 rounded-pill border border-night-border px-5 text-sm font-semibold text-night-ink transition-colors hover:bg-night-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-volt focus-visible:ring-offset-2 focus-visible:ring-offset-night"
          >
            Reports
          </Link>
        </div>
      </div>
    </section>
  )
}
