"use client"

import { Card } from "@/components/page"
import { PageError } from "@/components/page-error"

/**
 * Portal error boundary. The message is deliberately vague: a customer-facing
 * error must not describe internal failures, and `error.message` from a
 * server component could.
 */
export default function PortalError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <Card>
      <PageError error={error} reset={reset} message="Something went wrong loading this page." />
    </Card>
  )
}
