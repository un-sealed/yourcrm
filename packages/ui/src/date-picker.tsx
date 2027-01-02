import * as React from "react"
import { openNativePicker } from "./text-field"
import { cn } from "./utils"

export interface DatePickerProps extends React.InputHTMLAttributes<HTMLInputElement> {
  className?: string
  invalid?: boolean
}

/**
 * Date picker built on the native date input (no date-picker dependency is
 * installed in this workspace). Controlled via `value` (`YYYY-MM-DD`).
 */
export const DatePicker = React.forwardRef<HTMLInputElement, DatePickerProps>(function DatePicker(
  { className, invalid = false, onClick, ...props },
  ref,
) {
  return (
    <input
      ref={ref}
      type="date"
      onClick={(event) => {
        onClick?.(event)
        if (!event.defaultPrevented) openNativePicker(event)
      }}
      data-slot="date-picker"
      aria-invalid={invalid || undefined}
      className={cn(
        "h-10 w-full cursor-pointer rounded-ctl border bg-surface-1 px-3.5 text-sm text-ink-primary transition-[border-color,box-shadow] hover:border-border-strong",
        "focus-visible:border-brand focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand/10",
        "disabled:cursor-not-allowed disabled:opacity-50",
        "dark:[color-scheme:dark]",
        invalid ? "border-bad focus-visible:border-bad focus-visible:ring-bad/10" : "border-border",
        className,
      )}
      {...props}
    />
  )
})
