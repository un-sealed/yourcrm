"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { BackLink, Card } from "@/components/page"

/** Recoverable error boundary for a sequence detail page, with retry. */
export default function SequenceDetailError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("sequence detail failed", error)
  }, [error])

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/sequences" label="Sequences" className="mb-4" />
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading this sequence."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
