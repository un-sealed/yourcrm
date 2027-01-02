"use client"

import { useEffect, useState } from "react"
import { ErrorState } from "@unsealed-crm/ui"
import { isMissingPart, reloadOnce } from "@/lib/new-version"
import { reportError } from "@/lib/report-error"

type Problem = { reference: string | null; reloading: boolean }

/**
 * Reports an error that broke a page, and says what to show. When a deploy
 * removed a part of the app, the page reloads by itself, once.
 */
export function useProblem(error: unknown): Problem {
  const [problem, setProblem] = useState<Problem>({ reference: null, reloading: false })
  useEffect(() => {
    const reloading = isMissingPart(error) && reloadOnce()
    setProblem({ reference: reloading ? null : reportError(error), reloading })
  }, [error])
  return problem
}

/** Trying again cannot bring back a file that is gone; loading the new version can. */
export function retryFor(error: unknown, reset: () => void): () => void {
  return isMissingPart(error) ? () => window.location.reload() : reset
}

export function ReferenceLine({
  reference,
  intro = "If it happens again, tell us this code:",
}: {
  reference: string | null
  intro?: string
}) {
  if (!reference) return null
  return (
    <p className="text-center text-[12px] leading-relaxed text-ink-secondary">
      {intro}{" "}
      <span className="select-all break-all font-mono font-semibold text-ink-primary">
        {reference}
      </span>
    </p>
  )
}

/**
 * What every `error.tsx` shows. The error itself is for us, not for the
 * person in front of it: they get a plain sentence, a way on and a code that
 * leads to the details in the log.
 */
export function PageError({
  error,
  reset,
  message = "Something went wrong on this page.",
}: {
  error: unknown
  reset: () => void
  message?: string
}) {
  const { reference, reloading } = useProblem(error)
  if (reloading) {
    return (
      <p role="status" className="px-6 py-14 text-center text-sm text-ink-secondary">
        Loading the new version…
      </p>
    )
  }
  return (
    <div className="pb-4">
      <ErrorState className="pb-6" message={message} onRetry={retryFor(error, reset)} />
      <ReferenceLine reference={reference} />
    </div>
  )
}
