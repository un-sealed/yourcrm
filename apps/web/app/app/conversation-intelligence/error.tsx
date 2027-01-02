"use client"

import { Card, PageHeader } from "@/components/page"
import { PageError } from "@/components/page-error"

/** Recoverable error boundary for conversation intelligence, with retry. */
export default function ConversationIntelligenceError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader eyebrow="Automate & AI" title="Conversation intelligence" />
      <Card>
        <PageError
          error={error}
          reset={reset}
          message="Something went wrong loading conversation intelligence."
        />
      </Card>
    </div>
  )
}
