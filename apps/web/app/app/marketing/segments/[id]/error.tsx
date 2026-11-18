"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { BackLink, Card } from "@/components/page"

/** Recoverable error boundary for the segment detail page, with retry. */
export default function MarketingSegmentDetailError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("segment detail failed", error)
  }, [error])

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/marketing/segments" label="Segments" className="mb-4" />
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading this segment."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
