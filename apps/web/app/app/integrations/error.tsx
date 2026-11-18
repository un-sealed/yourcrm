"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { Card, PageHeader } from "@/components/page"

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
    <div className="mx-auto max-w-[1440px]">
      <PageHeader eyebrow="Settings" title="Integrations" />
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading integrations."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
