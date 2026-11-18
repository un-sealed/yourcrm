"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { Card } from "@/components/page"

/** Recoverable error boundary for the onboarding page, with retry. */
export default function OnboardingError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("onboarding page failed", error)
  }, [error])

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-2xl items-center px-3 py-8 md:px-4">
      <Card className="w-full">
        <ErrorState
          message={error.message || "Something went wrong loading onboarding."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
