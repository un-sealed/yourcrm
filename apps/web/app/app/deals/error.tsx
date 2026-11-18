"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"

/** Recoverable error boundary for the deals list, with retry. */
export default function DealsError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("deals list failed", error)
  }, [error])

  return (
    <ErrorState message={error.message || "Something went wrong loading deals."} onRetry={reset} />
  )
}
