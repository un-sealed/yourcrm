"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { BackLink, Card } from "@/components/page"

/** Recoverable error boundary for the quote detail page, with retry. */
export default function QuoteDetailError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("quote detail failed", error)
  }, [error])

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/quotes" label="Quotes" className="mb-4" />
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading this quote."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
