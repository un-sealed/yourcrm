import * as React from "react"
import { cn } from "./utils"

export interface TextAreaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  className?: string
  invalid?: boolean
}

/** Multi-line text input. Pair with `Field` for label/hint/error. */
export const TextArea = React.forwardRef<HTMLTextAreaElement, TextAreaProps>(function TextArea(
  { className, invalid = false, rows = 4, ...props },
  ref,
) {
  return (
    <textarea
      ref={ref}
      data-slot="text-area"
      rows={rows}
      aria-invalid={invalid || undefined}
      className={cn(
        "w-full rounded-[16px] border bg-surface-1 px-3.5 py-2.5 text-sm leading-relaxed text-ink-primary transition-[border-color,box-shadow] hover:border-border-strong",
        "placeholder:text-ink-muted",
        "focus-visible:border-brand focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand/10",
        "disabled:cursor-not-allowed disabled:opacity-50",
        invalid ? "border-bad focus-visible:border-bad focus-visible:ring-bad/10" : "border-border",
        className,
      )}
      {...props}
    />
  )
})
