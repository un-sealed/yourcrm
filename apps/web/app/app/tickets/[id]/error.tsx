"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { BackLink, Card } from "@/components/page"

/** Recoverable error boundary for the ticket detail page, with retry. */
export default function TicketDetailError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("ticket detail failed", error)
  }, [error])

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/tickets" label="Tickets" className="mb-4" />
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading this ticket."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
