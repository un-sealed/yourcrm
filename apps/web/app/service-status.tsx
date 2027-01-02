"use client"

import { useQuery } from "@tanstack/react-query"
import { cn } from "@unsealed-crm/ui"
import { getHealth } from "@/lib/api-client"
import { Card, CardHeader } from "@/components/page"

/** Whether the service can be reached, asked when the page opens. */
export function ServiceStatus({ className }: { className?: string }) {
  const health = useQuery({ queryKey: ["health"], queryFn: ({ signal }) => getHealth(signal) })
  const up = health.data?.status === "ok"
  const down = health.isError || (health.data !== undefined && !up)
  return (
    <Card className={className} aria-labelledby="service-status-heading">
      <CardHeader
        id="service-status-heading"
        title="Service status"
        subtitle="Checked when you opened this page"
        action={
          <span
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-pill px-3 text-[12px] font-semibold",
              health.isPending && "bg-surface-2 text-ink-secondary",
              down && "bg-bad-soft text-bad",
              up && "bg-good-soft text-good",
            )}
          >
            <span aria-hidden="true">{up ? "✓" : down ? "✕" : "…"}</span>
            {up ? "Online" : down ? "Unavailable" : "Checking"}
          </span>
        }
      />
      <div className="text-sm" data-testid="service-status" aria-live="polite">
        {health.isPending && <p className="text-ink-muted">Checking the service…</p>}
        {up && <p className="text-ink-secondary">Everything is up and running.</p>}
        {down && (
          <p className="rounded-[16px] bg-bad-soft px-4 py-3 text-bad">
            We can&apos;t reach the service right now. Try again in a few minutes.
          </p>
        )}
      </div>
    </Card>
  )
}
