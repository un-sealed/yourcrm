import { cn } from "@unsealed-crm/ui"
import { Icon } from "@/components/page"

/**
 * Import/export job presentation (Ink & Volt, spec §4): status as a labelled
 * badge tone, row progress as a brand fill over a hatched remainder with the
 * failed share in the bad status colour and the counts always in text.
 */

export type JobStatusTone = "success" | "secondary" | "destructive" | "info" | "warning"

export function jobStatusTone(status: string): JobStatusTone {
  if (status === "completed" || status === "validated") return "success"
  if (status === "failed") return "destructive"
  if (status === "running" || status === "validating") return "info"
  return "secondary"
}

const KIND_ICON = {
  import: <path d="M12 3v12M7 10l5 5 5-5M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />,
  export: <path d="M12 15V3M7 8l5-5 5 5M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />,
}

/** Rounded icon tile marking a job as an import (arrow in) or export (arrow out). */
export function JobKindTile({
  kind,
  size = "sm",
  className,
}: {
  kind: "import" | "export"
  size?: "sm" | "lg"
  className?: string
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center",
        size === "sm" && "h-8 w-8 rounded-[10px]",
        size === "lg" && "h-[72px] w-[72px] rounded-[20px]",
        kind === "import" ? "bg-volt text-volt-ink" : "bg-brand text-surface-1",
        className,
      )}
    >
      <Icon className={size === "lg" ? "h-7 w-7" : "h-4 w-4"}>{KIND_ICON[kind]}</Icon>
    </span>
  )
}

/** Row progress bar + caption. The bar is decorative; the caption carries the numbers. */
export function JobProgress({
  total,
  succeeded,
  failed,
  skipped,
  caption,
  size = "sm",
}: {
  total: number | null | undefined
  succeeded: number | null | undefined
  failed?: number | null | undefined
  skipped?: number | null | undefined
  caption: React.ReactNode
  size?: "sm" | "lg"
}) {
  const t = Math.max(0, total ?? 0)
  const ok = Math.max(0, succeeded ?? 0)
  const bad = Math.max(0, failed ?? 0)
  const skip = Math.max(0, skipped ?? 0)
  const pct = (n: number) => (t === 0 ? 0 : Math.min(100, (n / t) * 100))
  return (
    <div className={cn("flex min-w-[140px] flex-col", size === "lg" ? "gap-2.5" : "gap-1.5")}>
      <span
        aria-hidden="true"
        className={cn(
          "hatch flex w-full gap-[2px] overflow-hidden rounded-pill bg-surface-2",
          size === "lg" ? "h-3" : "h-1.5",
        )}
      >
        {ok > 0 ? (
          <span className="h-full rounded-pill bg-brand" style={{ width: `${pct(ok)}%` }} />
        ) : null}
        {bad > 0 ? (
          <span className="h-full rounded-pill bg-bad" style={{ width: `${pct(bad)}%` }} />
        ) : null}
        {skip > 0 ? (
          <span
            className="h-full rounded-pill bg-border-strong"
            style={{ width: `${pct(skip)}%` }}
          />
        ) : null}
      </span>
      <span
        className={cn(
          "tabular-nums",
          size === "lg" ? "text-[13px] text-ink-secondary" : "text-[12px] text-ink-muted",
        )}
      >
        {caption}
      </span>
    </div>
  )
}
