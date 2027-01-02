"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"

/** Recoverable error boundary for the people list, with retry. */
export default function PeopleError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("people list failed", error)
  }, [error])

  return (
    <ErrorState message={error.message || "Something went wrong loading people."} onRetry={reset} />
  )
}
