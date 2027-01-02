"use client"

import { Card } from "@/components/page"
import { PageError } from "@/components/page-error"

/** Recoverable error boundary for the sequence list, with retry. */
export default function SequencesError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="mx-auto max-w-[1440px]">
      <Card>
        <PageError
          error={error}
          reset={reset}
          message="Something went wrong loading your sequences."
        />
      </Card>
    </div>
  )
}
