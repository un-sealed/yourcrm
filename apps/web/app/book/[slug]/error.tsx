"use client"

import { Card } from "@/components/page"
import { PageError } from "@/components/page-error"

/** Recoverable error boundary for the public booking page, with retry. */
export default function PublicBookingError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-lg flex-col justify-center px-4 py-10">
      <Card>
        <PageError
          error={error}
          reset={reset}
          message="Something went wrong loading this booking page."
        />
      </Card>
    </div>
  )
}
