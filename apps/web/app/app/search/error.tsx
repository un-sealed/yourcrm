"use client"

import { Card, PageHeader } from "@/components/page"
import { PageError } from "@/components/page-error"

/** Recoverable error boundary for global search, with retry. */
export default function SearchError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader eyebrow="Workspace" title="Search" />
      <Card>
        <PageError error={error} reset={reset} message="Something went wrong loading search." />
      </Card>
    </div>
  )
}
