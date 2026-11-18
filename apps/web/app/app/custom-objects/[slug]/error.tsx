"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { BackLink, Card } from "@/components/page"

/** Recoverable error boundary for a custom object page, with retry. */
export default function CustomObjectError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("custom object page failed", error)
  }, [error])

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/custom-objects" label="All objects" className="mb-4" />
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading this object."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
