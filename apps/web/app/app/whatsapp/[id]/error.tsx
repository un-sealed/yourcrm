"use client"

import { BackLink, Card } from "@/components/page"
import { PageError } from "@/components/page-error"

/** Recoverable error boundary for a WhatsApp conversation thread, with retry. */
export default function WhatsAppThreadError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/whatsapp" label="WhatsApp" className="mb-4" />
      <Card>
        <PageError
          error={error}
          reset={reset}
          message="Something went wrong loading this conversation."
        />
      </Card>
    </div>
  )
}
