"use client"

import { Card, FormPage, PageHeader } from "@/components/page"
import { PageError } from "@/components/page-error"

/** Recoverable error boundary for notification preferences, with retry. */
export default function NotificationPreferencesError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <FormPage>
      <PageHeader
        back={{ href: "/app/settings", label: "Settings" }}
        title="Notification preferences"
      />
      <Card>
        <PageError
          error={error}
          reset={reset}
          message="Something went wrong loading notification preferences."
        />
      </Card>
    </FormPage>
  )
}
