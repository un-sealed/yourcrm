import { cn } from "@unsealed-crm/ui"
import { Icon, PAGE_ICONS } from "@/components/page"
import type { CallRecord } from "../types"

/** Arrow glyphs for call direction (inbound points in, outbound points out). */
export const CALL_ICONS = {
  inbound: <path d="M17 7 7 17M16 17H7V8" />,
  outbound: PAGE_ICONS.arrowUpRight,
  phone: PAGE_ICONS.phone,
  play: <path d="M7 4.5v15l12-7.5z" />,
}

/**
 * Round direction marker used where people rows use a monogram: a phone disc
 * with a small arrow badge. Direction is also spelled out next to it, so the
 * glyph is decorative.
 */
export function CallGlyph({
  direction,
  size = "sm",
}: {
  direction: CallRecord["direction"]
  size?: "sm" | "xl"
}) {
  const xl = size === "xl"
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative flex shrink-0 items-center justify-center rounded-full",
        xl ? "h-[72px] w-[72px] bg-night text-night-ink" : "h-8 w-8 bg-surface-2 text-ink-primary",
      )}
    >
      <Icon className={xl ? "h-7 w-7" : "h-4 w-4"}>{CALL_ICONS.phone}</Icon>
      <span
        className={cn(
          "absolute -bottom-0.5 -right-0.5 flex items-center justify-center rounded-full ring-2 ring-surface-1",
          xl ? "h-7 w-7" : "h-4 w-4",
          direction === "inbound" ? "bg-volt text-volt-ink" : "bg-brand text-surface-1",
        )}
      >
        <Icon className={xl ? "h-4 w-4" : "h-2.5 w-2.5"}>{CALL_ICONS[direction]}</Icon>
      </span>
    </span>
  )
}

/** "3m 05s" for a whole number of seconds; seconds alone under a minute. */
export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`
  const m = Math.floor(seconds / 60)
  const s = seconds % 60
  return `${m}m ${String(s).padStart(2, "0")}s`
}
