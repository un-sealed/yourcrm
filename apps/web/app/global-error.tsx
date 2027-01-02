"use client"

import { useEffect } from "react"
import { ReferenceLine, retryFor, useProblem } from "@/components/page-error"
import "./globals.css"

/** `next-themes` is gone with the layout, so the choice it stored is applied here. */
function applyStoredTheme(): void {
  try {
    const theme = window.localStorage.getItem("theme") ?? "light"
    const dark =
      theme === "dark" ||
      (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches)
    document.documentElement.classList.toggle("dark", dark)
  } catch {
    // Without storage the page stays light, like everywhere else.
  }
}

/**
 * Last-resort boundary: the root layout itself failed. This page replaces it,
 * so it renders its own <html> and <body> and leans on as little of the app
 * as it can.
 */
export default function GlobalError({ error, reset }: { error: Error; reset: () => void }) {
  const { reference, reloading } = useProblem(error)
  useEffect(applyStoredTheme, [])

  return (
    <html lang="en">
      <head>
        <title>Something went wrong | Unsealed CRM</title>
      </head>
      <body className="bg-page text-ink-primary">
        <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center px-4 py-10">
          <div
            role="alert"
            className="flex w-full flex-col items-center rounded-card bg-surface-1 px-6 py-12 text-center shadow-card sm:px-8"
          >
            <span
              aria-hidden="true"
              className="flex h-12 w-12 items-center justify-center rounded-full bg-bad-soft text-lg font-bold text-bad"
            >
              !
            </span>
            <h1 className="mt-5 text-[26px] font-light tracking-[-0.03em] text-ink-primary">
              {reloading ? "Loading the new version…" : "Something went wrong"}
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-ink-secondary">
              Unsealed CRM could not start. Everything you saved is safe.
            </p>
            <button
              type="button"
              onClick={retryFor(error, reset)}
              className="mb-6 mt-7 inline-flex h-11 items-center rounded-pill bg-brand px-6 text-sm font-semibold text-surface-1 transition-colors hover:bg-brand-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong focus-visible:ring-offset-2"
            >
              Try again
            </button>
            <ReferenceLine reference={reference} />
          </div>
        </main>
      </body>
    </html>
  )
}
