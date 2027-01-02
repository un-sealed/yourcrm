"use client"

import { Card, PageHeader } from "@/components/page"
import { PageError } from "@/components/page-error"

/** Recoverable error boundary for the AI approval queue, with retry. */
export default function AiGovernanceError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader eyebrow="Automate & AI" title="AI approvals" />
      <Card>
        <PageError
          error={error}
          reset={reset}
          message="Something went wrong loading the AI approval queue."
        />
      </Card>
    </div>
  )
}
