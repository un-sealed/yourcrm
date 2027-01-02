"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { Card, PageHeader } from "@/components/page"

/** Recoverable error boundary for conversation intelligence, with retry. */
export default function ConversationIntelligenceError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    // The message is already redacted of conversation content by the
    // domain service — see packages/crm/src/conversation-intelligence.
    console.error("conversation intelligence failed", error.message)
  }, [error])

  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader eyebrow="Automate & AI" title="Conversation intelligence" />
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading conversation intelligence."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
