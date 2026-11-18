import { cn } from "@unsealed-crm/ui"
import { formatDate, formatScore, healthTone, type CsHealthScore } from "../types"

/**
 * Health-score presentation for customer success (Ink & Volt, spec §1
 * "Status"): every score carries a status colour AND a glyph + word, never
 * colour alone. Buckets come from `healthTone` so the thresholds live in one
 * place (types.ts, covered by types.test.ts).
 */

const BAND = {
  success: { label: "Healthy", glyph: "↑", chip: "bg-good-soft text-good", fill: "bg-good" },
  warning: { label: "Watch", glyph: "→", chip: "bg-warn-soft text-warn", fill: "bg-warn" },
  destructive: { label: "At risk", glyph: "↓", chip: "bg-bad-soft text-bad", fill: "bg-bad" },
} as const

export function healthBand(score: number) {
  return BAND[healthTone(score)]
}

/** Score chip: number + glyph + band word on the band's soft status fill. */
export function HealthChip({
  score,
  size = "md",
  className,
}: {
  score: string | number | null | undefined
  size?: "sm" | "md" | "lg"
  className?: string
}) {
  const num = Number(score)
  if (score === null || score === undefined || !Number.isFinite(num)) {
    return (
      <span
        className={cn(
          "inline-flex h-7 items-center rounded-pill bg-surface-2 px-3 text-[12px] font-semibold text-ink-muted",
          className,
        )}
      >
        Not computed
      </span>
    )
  }
  const band = healthBand(num)
  return (
    <span
      className={cn(
        "inline-flex items-center gap-2 rounded-pill font-semibold",
        size === "sm" && "h-7 pl-1 pr-3 text-[12px]",
        size === "md" && "h-8 pl-1 pr-3.5 text-[13px]",
        size === "lg" && "h-11 pl-1.5 pr-4 text-[14px]",
        band.chip,
        className,
      )}
    >
      <span
        className={cn(
          "flex items-center justify-center rounded-full bg-surface-1 tabular-nums text-ink-primary",
          size === "sm" && "h-5 min-w-5 px-1.5 text-[11px]",
          size === "md" && "h-6 min-w-6 px-1.5 text-[12px]",
          size === "lg" && "h-8 min-w-8 px-2 text-[14px]",
        )}
      >
        {formatScore(num)}
      </span>
      <span className="sr-only">health,</span>
      <span>
        <span aria-hidden="true">{band.glyph} </span>
        {band.label}
      </span>
    </span>
  )
}

/**
 * The account's night hero: latest score set large, a band bar (status fill
 * over a hatched remainder) and the recompute action. One per screen.
 */
export function HealthHero({
  latest,
  recomputing,
  onRecompute,
}: {
  latest: CsHealthScore
  recomputing: boolean
  /** Omit to hide the recompute action (callers without `update`). */
  onRecompute?: () => void
}) {
  const num = Number(latest.score)
  const pct = Number.isFinite(num) ? Math.round(Math.min(100, Math.max(0, num))) : 0
  const band = healthBand(pct)
  return (
    <section
      aria-labelledby="health-hero-title"
      className="relative overflow-hidden rounded-card bg-night p-6 text-night-ink ring-1 ring-inset ring-night-border"
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-32 -left-16 h-64 w-80 rounded-full bg-volt opacity-20 blur-3xl"
      />
      <div className="relative flex items-center justify-between gap-3">
        <p
          id="health-hero-title"
          className="flex items-center gap-2 text-[14px] text-night-ink-muted"
        >
          <span aria-hidden="true" className="h-2 w-2 rounded-full bg-volt" />
          Health score
        </p>
        <span className="rounded-pill border border-night-border bg-night-2 px-2.5 py-1 text-[11px] font-semibold text-night-ink">
          <span aria-hidden="true">{band.glyph} </span>
          {band.label}
        </span>
      </div>
      <p className="relative mt-4 text-[54px] font-light leading-none tracking-[-0.035em]">
        {formatScore(latest.score)}
        <span className="ml-1 text-[18px] font-normal text-night-ink-muted">/ 100</span>
      </p>
      <p className="relative mt-2 text-[13px] text-night-ink-muted">
        Computed {formatDate(latest.computedAt)} from {latest.factors.length} factor
        {latest.factors.length === 1 ? "" : "s"}
      </p>
      <div
        role="progressbar"
        aria-label="Health score"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        className="hatch-night relative mt-6 flex h-3 w-full overflow-hidden rounded-pill bg-night-2"
      >
        <span
          className="h-full rounded-pill bg-volt"
          style={{ width: `${Math.max(pct, pct > 0 ? 2 : 0)}%` }}
        />
      </div>
      <div className="relative mt-2 flex justify-between text-[12px] text-night-ink-muted">
        <span>At risk &lt; 40</span>
        <span>Healthy ≥ 70</span>
      </div>
      {onRecompute ? (
        <button
          type="button"
          onClick={onRecompute}
          disabled={recomputing}
          className="relative mt-6 inline-flex h-11 items-center gap-2 rounded-pill bg-volt px-5 text-sm font-semibold text-volt-ink transition-colors hover:bg-volt-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-volt focus-visible:ring-offset-2 focus-visible:ring-offset-night disabled:opacity-60"
        >
          {recomputing ? "Recomputing…" : "Recompute health"}
        </button>
      ) : null}
    </section>
  )
}

/**
 * Score history as flex columns (spec §3 bar rules): latest solid brand,
 * earlier runs hatched, with a visually hidden list carrying the numbers.
 */
export function HealthHistoryBars({ history }: { history: CsHealthScore[] }) {
  const points = [...history].reverse()
  return (
    <div>
      <div aria-hidden="true" className="relative flex h-32 items-end gap-[2px]">
        <div className="absolute inset-x-0 top-0 border-t border-dashed border-border" />
        <div className="absolute inset-x-0 top-1/2 border-t border-dashed border-border" />
        <div className="absolute inset-x-0 bottom-0 border-t border-border" />
        {points.map((entry, i) => {
          const num = Number(entry.score)
          const h = Number.isFinite(num) ? Math.min(100, Math.max(0, num)) : 0
          const isLatest = i === points.length - 1
          return (
            <div key={entry.id} className="group relative flex h-full flex-1 items-end">
              <div
                className={cn(
                  "w-full rounded-t-[4px]",
                  isLatest ? "bg-brand" : "hatch bg-surface-2",
                )}
                style={{ height: h <= 0 ? "0" : `max(3px, ${h}%)` }}
              />
              <span className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded-[10px] bg-surface-1 px-2 py-1 text-[11px] font-semibold tabular-nums text-ink-primary shadow-pop ring-1 ring-border group-hover:block">
                {formatScore(entry.score)} · {formatDate(entry.computedAt)}
              </span>
            </div>
          )
        })}
      </div>
      <div className="mt-2 flex justify-between text-[11px] text-ink-muted">
        <span>{formatDate(points[0]?.computedAt)}</span>
        <span>Latest</span>
      </div>
    </div>
  )
}
