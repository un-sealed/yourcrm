"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { Card, PageHeader } from "@/components/page"

/** Recoverable error boundary for the marketplace catalogue, with retry. */
export default function MarketplaceError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("marketplace page failed", error)
  }, [error])

  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader eyebrow="Settings" title="Marketplace" />
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading the marketplace."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
