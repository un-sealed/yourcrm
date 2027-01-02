"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { Card } from "@/components/page"

/** Recoverable error boundary for the public booking page, with retry. */
export default function PublicBookingError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("public booking page failed", error)
  }, [error])

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-lg flex-col justify-center px-4 py-10">
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading this booking page."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
