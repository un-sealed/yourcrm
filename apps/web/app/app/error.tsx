"use client"

import { Card } from "@/components/page"
import { PageError } from "@/components/page-error"

/** App-shell error boundary: the failure inside a card, with the navigation still at hand. */
export default function AppError({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <div className="mx-auto max-w-[1440px]">
      <Card className="pt-10 md:pt-12">
        <h1 className="text-center text-[22px] font-light tracking-[-0.02em] text-ink-primary">
          Something went wrong
        </h1>
        <PageError
          error={error}
          reset={reset}
          message="This page could not be shown. We have been told about it."
        />
      </Card>
    </div>
  )
}
