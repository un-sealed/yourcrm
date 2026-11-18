"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"

/** Recoverable error boundary for the files list, with retry. */
export default function FilesError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("files list failed", error)
  }, [error])

  return (
    <ErrorState message={error.message || "Something went wrong loading files."} onRetry={reset} />
  )
}
