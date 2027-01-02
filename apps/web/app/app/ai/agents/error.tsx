"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { Card, PageHeader } from "@/components/page"

/** Recoverable error boundary for the AI agents page, with retry. */
export default function AiAgentsError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("ai agents page failed", error)
  }, [error])

  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader eyebrow="Automate & AI" title="AI agents" />
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading your AI agents."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
