"use client"

import { BackLink, Card } from "@/components/page"
import { PageError } from "@/components/page-error"

/** Recoverable error boundary for the dashboard detail page, with retry. */
export default function DashboardDetailError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/dashboards" label="Dashboards" className="mb-4" />
      <Card>
        <PageError
          error={error}
          reset={reset}
          message="Something went wrong loading this dashboard."
        />
      </Card>
    </div>
  )
}
