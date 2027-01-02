"use client"

import { Card, PageHeader } from "@/components/page"
import { PageError } from "@/components/page-error"

/** Recoverable error boundary for the settings shell, with retry. */
export default function SettingsError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader eyebrow="Workspace" title="Settings" />
      <Card>
        <PageError error={error} reset={reset} message="Something went wrong loading settings." />
      </Card>
    </div>
  )
}
