"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { BackLink, Card } from "@/components/page"

/** Recoverable error boundary for the app detail page, with retry. */
export default function MarketplaceAppError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("marketplace app detail page failed", error)
  }, [error])

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/marketplace" label="Marketplace" className="mb-4" />
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading this app."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
