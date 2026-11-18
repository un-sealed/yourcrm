"use client"

import { ErrorState } from "@unsealed-crm/ui"
import { Card } from "@/components/page"

/** App-shell error boundary: the failure inside a card, with retry. */
export default function AppError({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <div className="mx-auto max-w-[1440px]">
      <Card className="pt-10 md:pt-12">
        <h1 className="text-center text-[22px] font-light tracking-[-0.02em] text-ink-primary">
          Something went wrong
        </h1>
        <ErrorState
          className="pt-6"
          message={error.message || "This page hit an unexpected error."}
          onRetry={reset}
        />
      </Card>
    </div>
  )
}
