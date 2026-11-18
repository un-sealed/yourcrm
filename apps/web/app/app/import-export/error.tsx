"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { Card } from "@/components/page"

/** Recoverable error boundary for the import/export list, with retry. */
export default function ImportExportError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("import-export list failed", error)
  }, [error])

  return (
    <div className="mx-auto max-w-[1440px]">
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading import/export jobs."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
