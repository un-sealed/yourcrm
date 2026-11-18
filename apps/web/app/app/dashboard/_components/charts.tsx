import { cn } from "@unsealed-crm/ui"
import { formatCount, niceCountScale, peakIndex, shortDate } from "./format"

/**
 * Dashboard charts (docs/design/DASHBOARD-REDESIGN.md §3). Built from plain
 * flex columns rather than SVG so they fill any width without distorting
 * the 4px rounded data-ends, and so the hover layer is ordinary CSS.
 *
 * Shared rules: one axis, recessive dashed gridlines, no axis lines, 2px gap
 * between adjacent fills, a per-column hover tooltip, and a visually hidden
 * table carrying the same numbers for screen readers.
 */

function Gridlines({ ticks, ceiling }: { ticks: number[]; ceiling: number }) {
  return (
    <>
      {ticks.map((tick) => (
        <div
          key={tick}
          aria-hidden="true"
          className={cn(
            "absolute left-7 right-0 border-t",
            tick === 0 ? "border-border" : "border-dashed border-border",
          )}
          style={{ bottom: `${(tick / ceiling) * 100}%` }}
        >
          <span className="absolute -left-7 w-5 -translate-y-1/2 text-right text-[11px] tabular-nums text-ink-muted">
            {tick}
          </span>
        </div>
      ))}
    </>
  )
}

/** Tooltip anchored above a column; edge columns align inward so it never clips. */
function Tooltip({
  index,
  count,
  children,
}: {
  index: number
  count: number
  children: React.ReactNode
}) {
  const edge = index < 3 ? "left-0" : index > count - 4 ? "right-0" : "left-1/2 -translate-x-1/2"
  return (
    <div
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute bottom-full z-10 mb-2 hidden min-w-[132px] rounded-[14px] bg-surface-1 p-3 text-left shadow-pop ring-1 ring-border group-hover:block",
        edge,
      )}
    >
      {children}
    </div>
  )
}

function TooltipRow({ swatch, label, value }: { swatch: string; label: string; value: number }) {
  return (
    <p className="mt-1 flex items-center gap-2 text-[12px] text-ink-secondary">
      <span aria-hidden="true" className={cn("h-2 w-2 rounded-full", swatch)} />
      {label}
      <span className="ml-auto font-semibold tabular-nums text-ink-primary">{value}</span>
    </p>
  )
}

export type TrendPoint = { date: string; created: number; won: number }

/** Deals created vs won per day — grouped bars, series slots 1 and 2. */
export function TrendChart({ points }: { points: TrendPoint[] }) {
  const max = Math.max(0, ...points.map((p) => Math.max(p.created, p.won)))
  const { ceiling, ticks } = niceCountScale(max)
  const labelEvery = Math.max(1, Math.ceil(points.length / 5))
  const pct = (v: number) => (v <= 0 ? "0" : `max(3px, ${(v / ceiling) * 100}%)`)

  return (
    <div>
      <div className="relative h-[232px]">
        <Gridlines ticks={ticks} ceiling={ceiling} />
        <div className="absolute inset-y-0 left-7 right-0 flex items-end gap-[3px]">
          {points.map((p, i) => (
            <div
              key={p.date}
              className="group relative flex h-full min-w-0 flex-1 items-end justify-center gap-[2px] rounded-t-[6px] hover:bg-surface-2"
            >
              <span
                className="w-full max-w-[9px] rounded-t-[4px] bg-series-1"
                style={{ height: pct(p.created) }}
              />
              <span
                className="w-full max-w-[9px] rounded-t-[4px] bg-series-2"
                style={{ height: pct(p.won) }}
              />
              <Tooltip index={i} count={points.length}>
                <p className="text-[12px] font-semibold text-ink-primary">{shortDate(p.date)}</p>
                <TooltipRow swatch="bg-series-1" label="Created" value={p.created} />
                <TooltipRow swatch="bg-series-2" label="Won" value={p.won} />
              </Tooltip>
            </div>
          ))}
        </div>
      </div>
      <div aria-hidden="true" className="ml-7 mt-2 flex gap-[3px]">
        {points.map((p, i) => (
          <span key={p.date} className="relative min-w-0 flex-1 text-[11px] text-ink-muted">
            {i % labelEvery === 0 || i === points.length - 1 ? (
              <span
                className={cn(
                  "absolute whitespace-nowrap",
                  i === points.length - 1 ? "right-0" : "left-0",
                )}
              >
                {shortDate(p.date)}
              </span>
            ) : null}
          </span>
        ))}
      </div>
      {/* sr-only on the table itself is not enough: tables ignore the 1px
          height, and the tall hidden table made the whole document scroll. */}
      <div className="sr-only">
        <table>
          <caption>Deals created and won per day</caption>
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">Created</th>
              <th scope="col">Won</th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.date}>
                <th scope="row">{shortDate(p.date)}</th>
                <td>{p.created}</td>
                <td>{p.won}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export type WeekPoint = { date: string; label: string; count: number }

/**
 * Activity per day for the week — one series, so the busiest day is the
 * solid mark and the rest are hatched de-emphasis (not a second series, so
 * no legend). The busiest day carries the only direct label.
 */
export function WeekChart({ points }: { points: WeekPoint[] }) {
  const peak = peakIndex(points.map((p) => p.count))
  const max = Math.max(0, ...points.map((p) => p.count))
  const ceiling = max > 0 ? max * 1.18 : 1

  return (
    <div>
      <div className="flex h-[176px] items-end gap-2">
        {points.map((p, i) => {
          const isPeak = i === peak
          return (
            <div
              key={p.date}
              className="group relative flex h-full min-w-0 flex-1 flex-col items-center justify-end"
            >
              {isPeak ? (
                <span className="mb-1.5 rounded-pill bg-brand px-2 py-0.5 text-[11px] font-bold tabular-nums text-surface-1">
                  {formatCount(p.count)}
                </span>
              ) : null}
              <span
                className={cn(
                  "w-full rounded-t-[10px] transition-opacity group-hover:opacity-80",
                  isPeak ? "bg-brand" : "hatch bg-surface-2",
                )}
                style={{ height: p.count <= 0 ? "4px" : `max(6px, ${(p.count / ceiling) * 100}%)` }}
              />
              <Tooltip index={i} count={points.length}>
                <p className="text-[12px] font-semibold text-ink-primary">
                  {p.label} · {shortDate(p.date)}
                </p>
                <p className="mt-1 text-[12px] text-ink-secondary">
                  <span className="font-semibold tabular-nums text-ink-primary">
                    {formatCount(p.count)}
                  </span>{" "}
                  {p.count === 1 ? "activity" : "activities"}
                </p>
              </Tooltip>
            </div>
          )
        })}
      </div>
      <div aria-hidden="true" className="mt-2.5 flex gap-2">
        {points.map((p, i) => (
          <span
            key={p.date}
            className={cn(
              "min-w-0 flex-1 text-center text-[12px]",
              i === peak ? "font-semibold text-ink-primary" : "text-ink-muted",
            )}
          >
            {p.label}
          </span>
        ))}
      </div>
      <div className="sr-only">
        <table>
          <caption>Activities logged per day this week</caption>
          <tbody>
            {points.map((p) => (
              <tr key={p.date}>
                <th scope="row">{p.label}</th>
                <td>{p.count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
