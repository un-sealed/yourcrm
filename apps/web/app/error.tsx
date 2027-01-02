"use client"

import { BrandMark } from "@/components/brand-mark"
import { PageError } from "@/components/page-error"

/** Error boundary of the public pages. Pages inside the app have their own (`app/app/error.tsx`). */
export default function PublicError({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center px-4 py-10">
      <div className="flex w-full flex-col items-center rounded-card bg-surface-1 px-4 pt-10 shadow-card sm:px-8">
        <BrandMark className="h-12 w-12" />
        <h1 className="mt-6 text-[26px] font-light tracking-[-0.03em] text-ink-primary">
          Something went wrong
        </h1>
        <PageError error={error} reset={reset} message="This page could not be shown." />
      </div>
    </main>
  )
}
