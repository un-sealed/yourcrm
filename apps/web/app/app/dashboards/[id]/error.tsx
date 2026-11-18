"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { BackLink, Card } from "@/components/page"

/** Recoverable error boundary for the dashboard detail page, with retry. */
export default function DashboardDetailError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("dashboard detail failed", error)
  }, [error])

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/dashboards" label="Dashboards" className="mb-4" />
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading this dashboard."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
