"use client"

import { useEffect } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { Card, PageHeader } from "@/components/page"

/** Recoverable error boundary for the in-app onboarding checklist, with retry. */
export default function SettingsOnboardingError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error("onboarding checklist failed", error)
  }, [error])

  return (
    <div className="mx-auto w-full max-w-[1440px]">
      <PageHeader eyebrow="Settings" title="Onboarding checklist" />
      <Card>
        <ErrorState
          message={error.message || "Something went wrong loading the onboarding checklist."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
