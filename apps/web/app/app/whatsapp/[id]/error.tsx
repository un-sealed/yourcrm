"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { BackLink, Card } from "@/components/page"

/** Recoverable error boundary for a WhatsApp conversation thread, with retry. */
export default function WhatsAppThreadError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("whatsapp conversation thread failed", error)
  }, [error])

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/whatsapp" label="WhatsApp" className="mb-4" />
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading this conversation."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
