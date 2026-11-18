"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"

/** Recoverable error boundary for the quotes list, with retry. */
export default function QuotesError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("quotes list failed", error)
  }, [error])

  return (
    <ErrorState message={error.message || "Something went wrong loading quotes."} onRetry={reset} />
  )
}
