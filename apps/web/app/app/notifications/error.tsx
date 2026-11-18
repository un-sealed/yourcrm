"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"

/** Recoverable error boundary for the notification center, with retry. */
export default function NotificationsError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("notifications list failed", error)
  }, [error])

  return (
    <ErrorState
      message={error.message || "Something went wrong loading notifications."}
      onRetry={reset}
    />
  )
}
