"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { BackLink, Card } from "@/components/page"

/** Recoverable error boundary for the call detail page, with retry. */
export default function CallDetailError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("call detail failed", error)
  }, [error])

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/calling" label="Calling" className="mb-4" />
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading this call."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
