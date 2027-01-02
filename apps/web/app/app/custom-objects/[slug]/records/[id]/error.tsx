"use client"

import { useParams } from "next/navigation"
import { BackLink, Card } from "@/components/page"
import { PageError } from "@/components/page-error"

/** Recoverable error boundary for a custom record page, with retry. */
export default function CustomObjectRecordError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  const params = useParams<{ slug: string }>()
  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href={`/app/custom-objects/${params.slug}`} label="Back" className="mb-4" />
      <Card>
        <PageError
          error={error}
          reset={reset}
          message="Something went wrong loading this record."
        />
      </Card>
    </div>
  )
}
