"use client"

import { Card, PageHeader } from "@/components/page"
import { PageError } from "@/components/page-error"

/** Recoverable error boundary for the custom-objects list, with retry. */
export default function CustomObjectsError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader eyebrow="Settings" title="Custom objects" />
      <Card>
        <PageError
          error={error}
          reset={reset}
          message="Something went wrong loading custom objects."
        />
      </Card>
    </div>
  )
}
