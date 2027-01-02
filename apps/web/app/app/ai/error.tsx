"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { Card, PageHeader } from "@/components/page"
import { WAX } from "@/lib/wax"

/** Recoverable error boundary for the assistant, with retry. */
export default function AiError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("ai assistant failed", error)
  }, [error])

  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader eyebrow="AI assistant" title={WAX.name} />
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading Wax."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
