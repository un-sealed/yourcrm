"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { Card, PageHeader } from "@/components/page"

/** Recoverable error boundary for global search, with retry. */
export default function SearchError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("global search failed", error)
  }, [error])

  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader eyebrow="Workspace" title="Search" />
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading search."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
