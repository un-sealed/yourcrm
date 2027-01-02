"use client"

import { Card, PageHeader } from "@/components/page"
import { PageError } from "@/components/page-error"

/** Recoverable error boundary for the marketplace catalogue, with retry. */
export default function MarketplaceError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader eyebrow="Settings" title="Marketplace" />
      <Card>
        <PageError
          error={error}
          reset={reset}
          message="Something went wrong loading the marketplace."
        />
      </Card>
    </div>
  )
}
