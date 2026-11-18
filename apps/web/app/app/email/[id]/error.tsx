"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { BackLink, Card } from "@/components/page"

/** Recoverable error boundary for the email thread detail page, with retry. */
export default function EmailThreadError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("email thread detail failed", error)
  }, [error])

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/email" label="Email" className="mb-4" />
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading this thread."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
