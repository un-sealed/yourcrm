import { seriesMax } from "./grid-math"
import type {
  DashboardWidget,
  MetricWidgetConfig,
  SeriesWidgetConfig,
  TableWidgetConfig,
} from "../types"

/**
 * Widget body renderer. No charting library is installed in this workspace
 * and module agents may not add one (`AGENTS.md`), so bar/line widgets are
 * small, accessible, dependency-free charts driven by
 * `widget.config.series`. `config` is P0 preview data (typed in by hand)
 * until the reports module (owned separately) can execute `reportId` and
 * feed real series into it.
 *
 * "Ink & Volt" chart rules (docs/design/DASHBOARD-REDESIGN.md §3/§5): bars
 * are flex columns with 4px rounded tops; a single series shows its peak in
 * solid `--brand` and the rest hatched; the line uses series slot 1. No
 * hardcoded colours — everything is a token.
 */

const CHART_WIDTH = 240
const CHART_HEIGHT = 96

function NoData({ hint }: { hint: string }) {
  return (
    <p className="rounded-[16px] bg-surface-2 px-3 py-2.5 text-[12px] leading-relaxed text-ink-muted">
      {hint}
    </p>
  )
}

function MetricBody({ config }: { config: MetricWidgetConfig | null }) {
  if (!config || config.value === undefined) {
    return <NoData hint="Set a value in the widget's config to preview a number here." />
  }
  return (
    <p className="text-[34px] font-light leading-none tracking-[-0.03em] text-ink-primary">
      {config.value.toLocaleString()}
      {config.unit ? (
        <span className="ml-1.5 text-[14px] font-medium tracking-normal text-ink-muted">
          {config.unit}
        </span>
      ) : null}
    </p>
  )
}

function TableBody({ config }: { config: TableWidgetConfig | null }) {
  const columns = config?.columns ?? []
  const rows = config?.rows ?? []
  if (columns.length === 0) {
    return <NoData hint="Add columns and rows in the widget's config to preview a table here." />
  }
  return (
    <div className="overflow-hidden rounded-[16px] border border-border">
      <table className="w-full text-left text-[12px]">
        <caption className="sr-only">Widget table preview</caption>
        <thead className="bg-surface-2">
          <tr>
            {columns.map((col) => (
              <th
                key={col}
                scope="col"
                className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-ink-muted"
              >
                {col}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, 5).map((row, i) => (
            <tr key={`${i}-${row.join("|")}`} className="border-t border-border">
              {row.map((cell, j) => (
                <td key={`${j}-${cell}`} className="px-3 py-2 tabular-nums text-ink-secondary">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function BarChart({ config }: { config: SeriesWidgetConfig | null }) {
  const series = config?.series ?? []
  if (series.length === 0) {
    return <NoData hint="Add a series in the widget's config to preview a bar chart here." />
  }
  const max = seriesMax(series)
  const peak = series.reduce((best, s, i) => (s.value > (series[best]?.value ?? 0) ? i : best), 0)
  return (
    <div
      role="img"
      aria-label={`Bar chart: ${series.map((s) => `${s.label} ${s.value}`).join(", ")}`}
    >
      <div aria-hidden="true" className="flex h-20 items-end gap-[3px] border-b border-border">
        {series.map((s, i) => (
          <div
            key={s.label}
            className="flex h-full min-w-0 flex-1 flex-col items-center justify-end"
            title={`${s.label}: ${s.value}`}
          >
            {i === peak ? (
              <span className="mb-1 rounded-pill bg-brand px-1.5 text-[10px] font-bold tabular-nums text-surface-1">
                {s.value.toLocaleString()}
              </span>
            ) : null}
            <span
              className={
                i === peak
                  ? "w-full max-w-[28px] rounded-t-[4px] bg-brand"
                  : "hatch w-full max-w-[28px] rounded-t-[4px] bg-surface-2"
              }
              style={{ height: s.value <= 0 ? "2px" : `max(3px, ${(s.value / max) * 70}%)` }}
            />
          </div>
        ))}
      </div>
      <div aria-hidden="true" className="mt-1.5 flex gap-[3px]">
        {series.map((s, i) => (
          <span
            key={s.label}
            className={
              i === peak
                ? "min-w-0 flex-1 truncate text-center text-[10px] font-semibold text-ink-primary"
                : "min-w-0 flex-1 truncate text-center text-[10px] text-ink-muted"
            }
          >
            {s.label.slice(0, 6)}
          </span>
        ))}
      </div>
    </div>
  )
}

function LineChart({ config }: { config: SeriesWidgetConfig | null }) {
  const series = config?.series ?? []
  if (series.length === 0) {
    return <NoData hint="Add a series in the widget's config to preview a line chart here." />
  }
  const max = seriesMax(series)
  const stepX = series.length > 1 ? CHART_WIDTH / (series.length - 1) : 0
  const points = series
    .map((s, i) => {
      const x = series.length > 1 ? i * stepX : CHART_WIDTH / 2
      const y = CHART_HEIGHT - 16 - (s.value / max) * (CHART_HEIGHT - 24)
      return `${x},${y}`
    })
    .join(" ")
  return (
    <svg
      viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
      role="img"
      aria-label={`Line chart: ${series.map((s) => `${s.label} ${s.value}`).join(", ")}`}
      className="h-24 w-full overflow-visible text-series-1"
    >
      {[0.25, 0.5, 0.75].map((f) => (
        <line
          key={f}
          x1={0}
          x2={CHART_WIDTH}
          y1={CHART_HEIGHT - 16 - f * (CHART_HEIGHT - 24)}
          y2={CHART_HEIGHT - 16 - f * (CHART_HEIGHT - 24)}
          strokeDasharray="3 4"
          className="stroke-border"
          strokeWidth={1}
        />
      ))}
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {series.map((s, i) => {
        const x = series.length > 1 ? i * stepX : CHART_WIDTH / 2
        const y = CHART_HEIGHT - 16 - (s.value / max) * (CHART_HEIGHT - 24)
        return (
          <circle
            key={s.label}
            cx={x}
            cy={y}
            r={3}
            fill="currentColor"
            className="stroke-surface-1"
            strokeWidth={1.5}
          />
        )
      })}
    </svg>
  )
}

export function WidgetBody({ widget }: { widget: DashboardWidget }) {
  switch (widget.type) {
    case "metric":
      return <MetricBody config={widget.config as MetricWidgetConfig | null} />
    case "table":
      return <TableBody config={widget.config as TableWidgetConfig | null} />
    case "bar":
      return <BarChart config={widget.config as SeriesWidgetConfig | null} />
    case "line":
      return <LineChart config={widget.config as SeriesWidgetConfig | null} />
    default:
      return <NoData hint="Unknown widget type." />
  }
}
