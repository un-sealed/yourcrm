"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { Card, PageHeader } from "@/components/page"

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
    <div className="mx-auto max-w-[1440px]">
      <PageHeader eyebrow="Workspace" title="Settings" />
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading settings."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
