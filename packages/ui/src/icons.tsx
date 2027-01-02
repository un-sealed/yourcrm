import * as React from "react"
import { cn } from "./utils"

/**
 * The ✕ used by every dismiss/remove button. A drawn glyph rather than the
 * text character, which Manrope lacks and the fallback font draws heavier
 * and off-centre.
 */
export function CloseGlyph({ className }: { className?: string }): React.ReactElement {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.4}
      strokeLinecap="round"
      aria-hidden="true"
      className={cn("h-3.5 w-3.5 shrink-0", className)}
    >
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  )
}

/** Sort state of a table column: a stacked pair, the active half in ink. */
export function SortGlyph({
  direction,
  className,
}: {
  direction: "asc" | "desc" | null
  className?: string
}): React.ReactElement {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cn("h-3.5 w-3.5 shrink-0", className)}
    >
      <path d="m8 10 4-4 4 4" opacity={direction === "asc" ? 1 : 0.35} />
      <path d="m8 14 4 4 4-4" opacity={direction === "desc" ? 1 : 0.35} />
    </svg>
  )
}
