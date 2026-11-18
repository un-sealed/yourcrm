"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { Card, PageHeader } from "@/components/page"

/** Recoverable error boundary for the API & webhooks page, with retry. */
export default function ApiWebhooksError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("api-webhooks page failed", error)
  }, [error])

  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader eyebrow="Settings" title="API & webhooks" />
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading API keys and webhooks."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
