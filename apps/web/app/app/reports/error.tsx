"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { Card } from "@/components/page"

/** Recoverable error boundary for the reports list, with retry. */
export default function ReportsError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("reports list failed", error)
  }, [error])

  return (
    <div className="mx-auto max-w-[1440px]">
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading reports."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
