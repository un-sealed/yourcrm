"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { BackLink, Card } from "@/components/page"

/** Recoverable error boundary for the booking link detail page, with retry. */
export default function BookingLinkDetailError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("booking link detail failed", error)
  }, [error])

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/booking-links" label="Booking links" className="mb-4" />
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading this booking link."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
