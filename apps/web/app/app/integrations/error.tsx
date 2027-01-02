"use client"

import { Card, PageHeader } from "@/components/page"
import { PageError } from "@/components/page-error"

/** Recoverable error boundary for the integrations page, with retry. */
export default function IntegrationsError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader eyebrow="Settings" title="Integrations" />
      <Card>
        <PageError
          error={error}
          reset={reset}
          message="Something went wrong loading integrations."
        />
      </Card>
    </div>
  )
}
