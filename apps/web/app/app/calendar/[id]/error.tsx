"use client"

import { BackLink, Card } from "@/components/page"
import { PageError } from "@/components/page-error"

/** Recoverable error boundary for the calendar event detail page, with retry. */
export default function CalendarEventDetailError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/calendar" label="Calendar" className="mb-4" />
      <Card>
        <PageError error={error} reset={reset} message="Something went wrong loading this event." />
      </Card>
    </div>
  )
}
