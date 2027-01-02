"use client"

import { useCallback, useEffect, useTransition } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@unsealed-crm/ui"
import { getHealth } from "@/lib/api-client"
import { BrandMark } from "./brand-mark"

const RETRY_EVERY_MS = 15_000
const ANSWER_WITHIN_MS = 10_000

/**
 * Shown instead of the app when the API cannot be reached, so nobody mistakes an outage for
 * being signed out. Tries again by itself: an outage is usually a restart of a few seconds.
 */
export function ServiceUnavailable() {
  const router = useRouter()
  const [retrying, startRetry] = useTransition()

  const retry = useCallback(() => {
    startRetry(async () => {
      // A release restarts the web server as well. Refreshing while it is away would replace this
      // page with the browser's own error page, and nothing would try again from there.
      const webServerAnswers = await getHealth(AbortSignal.timeout(ANSWER_WITHIN_MS)).then(
        () => true,
        () => false,
      )
      if (webServerAnswers) startRetry(() => router.refresh())
    })
  }, [router])

  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) retry()
    }, RETRY_EVERY_MS)
    return () => clearInterval(timer)
  }, [retry])

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center px-4 py-10">
      <div
        role="alert"
        className="flex w-full flex-col items-center rounded-card bg-surface-1 px-6 py-12 text-center shadow-card sm:px-8"
      >
        <BrandMark className="h-12 w-12" />
        <h1 className="mt-6 text-[26px] font-light leading-tight tracking-[-0.03em] text-ink-primary">
          We can&apos;t reach Unsealed CRM right now
        </h1>
        <p className="mt-2 text-sm text-ink-secondary">
          You are still signed in and your data is safe. This page tries again every few seconds.
        </p>
        <Button type="button" size="lg" className="mt-7" disabled={retrying} onClick={retry}>
          {retrying ? "Trying again…" : "Try again"}
        </Button>
      </div>
    </main>
  )
}
