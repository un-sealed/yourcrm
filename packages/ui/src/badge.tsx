import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "./utils"

const badgeVariants = cva(
  "inline-flex h-6 items-center gap-1 whitespace-nowrap rounded-pill px-2.5 text-[12px] font-semibold capitalize transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong",
  {
    variants: {
      tone: {
        default: "bg-brand text-surface-1",
        secondary: "bg-surface-2 text-ink-secondary",
        outline: "border border-border bg-surface-1 text-ink-secondary",
        success: "bg-good-soft text-good",
        warning: "bg-warn-soft text-warn",
        info: "bg-info-soft text-info",
        destructive: "bg-bad-soft text-bad",
      },
    },
    defaultVariants: { tone: "default" },
  },
)

export type BadgeTone = NonNullable<VariantProps<typeof badgeVariants>["tone"]>

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {
  className?: string
}

/** Small status/count label. `tone` is color plus text — never color alone. */
export const Badge = React.forwardRef<HTMLSpanElement, BadgeProps>(function Badge(
  { className, tone, ...props },
  ref,
) {
  return (
    <span
      ref={ref}
      data-slot="badge"
      className={cn(badgeVariants({ tone }), className)}
      {...props}
    />
  )
})

export { badgeVariants }
