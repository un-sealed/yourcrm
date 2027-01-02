"use client"

import { Card, PageHeader } from "@/components/page"
import { PageError } from "@/components/page-error"

/** Recoverable error boundary for the in-app onboarding checklist, with retry. */
export default function SettingsOnboardingError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="mx-auto w-full max-w-[1440px]">
      <PageHeader eyebrow="Settings" title="Onboarding checklist" />
      <Card>
        <PageError
          error={error}
          reset={reset}
          message="Something went wrong loading the onboarding checklist."
        />
      </Card>
    </div>
  )
}
