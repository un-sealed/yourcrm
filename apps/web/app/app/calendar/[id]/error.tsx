"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { BackLink, Card } from "@/components/page"

/** Recoverable error boundary for the calendar event detail page, with retry. */
export default function CalendarEventDetailError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("calendar event detail failed", error)
  }, [error])

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/calendar" label="Calendar" className="mb-4" />
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading this event."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
