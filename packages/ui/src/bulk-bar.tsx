import * as React from "react"
import { Button } from "./button"
import { CloseGlyph } from "./icons"
import { cn } from "./utils"

export interface BulkBarProps extends React.HTMLAttributes<HTMLDivElement> {
  selectedCount: number
  onClear?: () => void
  clearLabel?: string
  children?: React.ReactNode
  className?: string
}

/**
 * Floating action bar for bulk operations. Renders nothing when
 * `selectedCount` is zero; `children` is the actions slot.
 */
export const BulkBar = React.forwardRef<HTMLDivElement, BulkBarProps>(function BulkBar(
  { selectedCount, onClear, clearLabel = "Clear selection", children, className, ...props },
  ref,
) {
  if (selectedCount <= 0) {
    return null
  }
  return (
    <div
      ref={ref}
      role="toolbar"
      aria-label={`Bulk actions for ${selectedCount} selected`}
      data-slot="bulk-bar"
      className={cn(
        "fixed bottom-6 left-1/2 z-50 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2 rounded-pill bg-night py-2 pl-2 pr-2 text-night-ink shadow-pop ring-1 ring-night-border",
        className,
      )}
      {...props}
    >
      <span
        aria-live="polite"
        className="whitespace-nowrap rounded-pill bg-volt px-3 py-1.5 text-[13px] font-semibold text-volt-ink"
      >
        {selectedCount} selected
      </span>
      <span className="flex items-center gap-1.5 px-1">{children}</span>
      {onClear !== undefined ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onClear}
          aria-label={clearLabel}
          className="h-8 w-8 px-0 text-night-ink-muted hover:bg-night-2 hover:text-night-ink"
        >
          <CloseGlyph />
        </Button>
      ) : null}
    </div>
  )
})
