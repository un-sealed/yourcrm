"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { Card, FormPage, PageHeader } from "@/components/page"

/** Recoverable error boundary for notification preferences, with retry. */
export default function NotificationPreferencesError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("notification preferences failed", error)
  }, [error])

  return (
    <FormPage>
      <PageHeader
        back={{ href: "/app/settings", label: "Settings" }}
        title="Notification preferences"
      />
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading notification preferences."}
          onRetry={reset}
        />
      </Card>
    </FormPage>
  )
}
