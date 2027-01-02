"use client"

import { Card, PageHeader } from "@/components/page"
import { PageError } from "@/components/page-error"
import { WAX } from "@/lib/wax"

/** Recoverable error boundary for the assistant, with retry. */
export default function AiError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader eyebrow="AI assistant" title={WAX.name} />
      <Card>
        <PageError error={error} reset={reset} message="Something went wrong loading Wax." />
      </Card>
    </div>
  )
}
