/**
 * Pure formatting and scale helpers for the dashboard. Kept out of the
 * components so they are unit-testable without rendering React.
 */

export function formatMoney(value: number, currency: string): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    maximumFractionDigits: 0,
  }).format(value)
}

export function formatCount(value: number): string {
  return new Intl.NumberFormat("en-US").format(value)
}

/**
 * A KPI delta as a chip, or `null` for no chip.
 *
 * The API's `delta` is an ABSOLUTE change against the prior period (a count,
 * or a money amount), never a ratio. `null` means "no prior period to
 * compare with" — unknown, not zero — and renders nothing. A literal `0` is
 * genuinely unchanged and renders as a flat chip rather than "▲ 0".
 */
export type DeltaChip = { text: string; direction: "up" | "down" | "flat" }

export function deltaChip(
  delta: number | null,
  format: (value: number) => string = formatCount,
): DeltaChip | null {
  if (delta === null || !Number.isFinite(delta)) return null
  if (delta === 0) return { text: "No change", direction: "flat" }
  return { text: format(Math.abs(delta)), direction: delta > 0 ? "up" : "down" }
}

/**
 * Integer axis for small counts: a ceiling at or above `max` that divides
 * into `tickCount` whole steps, so gridlines land on whole numbers.
 */
export function niceCountScale(max: number, tickCount = 3): { ceiling: number; ticks: number[] } {
  const safe = Number.isFinite(max) && max > 0 ? max : 0
  const step = Math.max(1, Math.ceil(safe / tickCount))
  const ceiling = step * tickCount
  return { ceiling, ticks: Array.from({ length: tickCount + 1 }, (_, i) => i * step) }
}

/** "2026-11-03" -> "Nov 3" (UTC, so the label never shifts a day by timezone). */
export function shortDate(isoDate: string): string {
  const d = new Date(`${isoDate.slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) return isoDate
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })
}

/** Relative age for "updated" columns: "just now", "5m ago", "3h ago", "4d ago", else a date. */
export function relativeTime(iso: string, now: Date = new Date()): string {
  const then = new Date(iso)
  const ms = now.getTime() - then.getTime()
  if (Number.isNaN(ms)) return ""
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return "just now"
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days}d ago`
  return then.toLocaleDateString("en-US", { month: "short", day: "numeric" })
}

/** Index of the first maximum, or -1 when every value is zero (nothing to highlight). */
export function peakIndex(values: number[]): number {
  let best = -1
  let bestValue = 0
  values.forEach((v, i) => {
    if (v > bestValue) {
      best = i
      bestValue = v
    }
  })
  return best
}

/** Deal stage -> display label ("closed_won" -> "Closed won"). */
export function stageLabel(stage: string): string {
  const words = stage.replace(/[_-]+/g, " ").trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** Won/lost are outcomes (status tokens); every other stage is still in play. */
export function stageTone(stage: string): "good" | "bad" | "open" {
  const s = stage.toLowerCase()
  if (s === "won" || s === "closed_won") return "good"
  if (s === "lost" || s === "closed_lost") return "bad"
  return "open"
}
