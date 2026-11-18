"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { BackLink, Card } from "@/components/page"

/** Recoverable error boundary for the company detail page, with retry. */
export default function CompanyDetailError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("company detail failed", error)
  }, [error])

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/companies" label="Companies" className="mb-4" />
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading this company."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
