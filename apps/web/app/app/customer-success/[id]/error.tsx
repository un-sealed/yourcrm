"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { BackLink, Card } from "@/components/page"

/** Recoverable error boundary for the CS account detail page, with retry. */
export default function CustomerSuccessAccountError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("customer success account detail failed", error)
  }, [error])

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/customer-success" label="Customer success" className="mb-4" />
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading this account."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
