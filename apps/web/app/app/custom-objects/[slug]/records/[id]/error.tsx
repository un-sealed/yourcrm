"use client"

import { useEffect } from "react"
import { useParams } from "next/navigation"
import { ErrorState } from "@unsealed-crm/ui"
import { BackLink, Card } from "@/components/page"

/** Recoverable error boundary for a custom record page, with retry. */
export default function CustomObjectRecordError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  const params = useParams<{ slug: string }>()
  useEffect(() => {
    console.error("custom record page failed", error)
  }, [error])

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href={`/app/custom-objects/${params.slug}`} label="Back" className="mb-4" />
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading this record."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
