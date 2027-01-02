"use client"

import { Card } from "@/components/page"
import { PageError } from "@/components/page-error"

/** Recoverable error boundary for the onboarding page, with retry. */
export default function OnboardingError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-2xl items-center px-3 py-8 md:px-4">
      <Card className="w-full">
        <PageError error={error} reset={reset} message="Something went wrong loading onboarding." />
      </Card>
    </div>
  )
}
