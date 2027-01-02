"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { BackLink, Card } from "@/components/page"

/** Recoverable error boundary for the campaigns list, with retry. */
export default function MarketingCampaignsError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("campaigns list failed", error)
  }, [error])

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/marketing" label="Marketing" className="mb-4" />
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading campaigns."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
