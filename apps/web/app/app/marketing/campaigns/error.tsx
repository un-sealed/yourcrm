"use client"

import { BackLink, Card } from "@/components/page"
import { PageError } from "@/components/page-error"

/** Recoverable error boundary for the campaigns list, with retry. */
export default function MarketingCampaignsError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/marketing" label="Marketing" className="mb-4" />
      <Card>
        <PageError error={error} reset={reset} message="Something went wrong loading campaigns." />
      </Card>
    </div>
  )
}
