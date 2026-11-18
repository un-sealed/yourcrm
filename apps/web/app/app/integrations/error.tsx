"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"

/** Recoverable error boundary for the integrations page, with retry. */
export default function IntegrationsError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("integrations page failed", error)
  }, [error])

  return (
    <ErrorState
      message={error.message || "Something went wrong loading integrations."}
      onRetry={reset}
    />
  )
}
