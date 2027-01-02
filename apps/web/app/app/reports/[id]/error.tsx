"use client"

import { BackLink, Card } from "@/components/page"
import { PageError } from "@/components/page-error"

/** Recoverable error boundary for a single report, with retry. */
export default function ReportError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/reports" label="Reports" className="mb-4" />
      <Card>
        <PageError
          error={error}
          reset={reset}
          message="Something went wrong loading this report."
        />
      </Card>
    </div>
  )
}
