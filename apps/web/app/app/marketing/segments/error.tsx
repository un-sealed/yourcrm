"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { BackLink, Card } from "@/components/page"

/** Recoverable error boundary for the segments list, with retry. */
export default function MarketingSegmentsError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("segments list failed", error)
  }, [error])

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/marketing" label="Marketing" className="mb-4" />
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading segments."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
