"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { Card, PageHeader } from "@/components/page"

/** Recoverable error boundary for the AI approval queue, with retry. */
export default function AiGovernanceError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("ai governance page failed", error)
  }, [error])

  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader eyebrow="Automate & AI" title="AI approvals" />
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading the AI approval queue."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
