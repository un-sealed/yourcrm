"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { BackLink, Card } from "@/components/page"

/** Recoverable error boundary for the campaign detail page, with retry. */
export default function MarketingCampaignDetailError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("campaign detail failed", error)
  }, [error])

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/marketing/campaigns" label="Campaigns" className="mb-4" />
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading this campaign."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
