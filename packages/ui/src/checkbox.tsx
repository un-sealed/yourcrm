import * as React from "react"
import { cn } from "./utils"

export interface CheckboxProps extends React.InputHTMLAttributes<HTMLInputElement> {
  indeterminate?: boolean
  className?: string
}

function setCheckboxRefs(
  node: HTMLInputElement | null,
  indeterminate: boolean | undefined,
  forwarded: React.ForwardedRef<HTMLInputElement>,
): void {
  if (node !== null && indeterminate !== undefined) {
    node.indeterminate = indeterminate
  }
  if (typeof forwarded === "function") {
    forwarded(node)
  } else if (forwarded !== null && typeof forwarded === "object") {
    ;(forwarded as React.MutableRefObject<HTMLInputElement | null>).current = node
  }
}

/**
 * Native checkbox (keeps forms, labels and keyboard for free) drawn as a
 * rounded square that fills with brand ink — volt in dark mode — with the
 * check or dash mark from the `--checkbox-*` tokens. Supports `indeterminate`.
 */
export const Checkbox = React.forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox(
  { indeterminate, className, ...props },
  ref,
) {
  return (
    <input
      ref={(node) => setCheckboxRefs(node, indeterminate, ref)}
      type="checkbox"
      data-slot="checkbox"
      aria-checked={indeterminate === true ? "mixed" : undefined}
      className={cn(
        "h-[18px] w-[18px] shrink-0 cursor-pointer appearance-none rounded-[6px] border-[1.5px] border-border-strong bg-surface-1 bg-center bg-no-repeat transition-[background-color,border-color,box-shadow] duration-100 [background-size:12px] hover:border-ink-muted",
        "checked:border-brand checked:bg-brand checked:[background-image:var(--checkbox-check)] checked:hover:border-brand",
        "indeterminate:border-brand indeterminate:bg-brand indeterminate:[background-image:var(--checkbox-dash)]",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong focus-visible:ring-offset-2 focus-visible:ring-offset-surface-1",
        "disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    />
  )
})
