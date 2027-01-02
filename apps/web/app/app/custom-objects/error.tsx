"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { Card, PageHeader } from "@/components/page"

/** Recoverable error boundary for the custom-objects list, with retry. */
export default function CustomObjectsError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("custom objects list failed", error)
  }, [error])

  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader eyebrow="Settings" title="Custom objects" />
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading custom objects."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
