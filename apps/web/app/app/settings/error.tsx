"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"

/** Recoverable error boundary for the settings shell, with retry. */
export default function SettingsError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("settings page failed", error)
  }, [error])

  return (
    <ErrorState
      message={error.message || "Something went wrong loading settings."}
      onRetry={reset}
    />
  )
}
