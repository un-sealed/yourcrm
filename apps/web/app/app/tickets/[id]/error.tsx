"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"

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
    <ErrorState
      message={error.message || "Something went wrong loading this ticket."}
      onRetry={reset}
    />
  )
}
