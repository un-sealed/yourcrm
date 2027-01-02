"use client"

import { Card, PageHeader } from "@/components/page"
import { PageError } from "@/components/page-error"

/** Recoverable error boundary for the API & webhooks page, with retry. */
export default function ApiWebhooksError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader eyebrow="Settings" title="API & webhooks" />
      <Card>
        <PageError
          error={error}
          reset={reset}
          message="Something went wrong loading API keys and webhooks."
        />
      </Card>
    </div>
  )
}
