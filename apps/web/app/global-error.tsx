"use client"

import "./globals.css"

/**
 * Last-resort boundary: it replaces the root layout, so it renders its own
 * <html>/<body> and must not depend on app components that may have failed.
 */
export default function GlobalError({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <html lang="en">
      <body className="bg-page text-ink-primary">
        <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center px-4 py-10">
          <div className="flex w-full flex-col items-center rounded-card bg-surface-1 px-6 py-12 text-center shadow-card sm:px-8">
            <span
              aria-hidden="true"
              className="flex h-12 w-12 items-center justify-center rounded-full bg-bad-soft text-lg font-bold text-bad"
            >
              !
            </span>
            <h1 className="mt-5 text-[26px] font-light tracking-[-0.03em] text-ink-primary">
              Unsealed CRM crashed
            </h1>
            <p className="mt-2 break-words text-sm text-ink-secondary">{error.message}</p>
            <button
              onClick={reset}
              className="mt-7 inline-flex h-11 items-center rounded-pill bg-brand px-6 text-sm font-semibold text-surface-1 transition-colors hover:bg-brand-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong focus-visible:ring-offset-2"
            >
              Reload
            </button>
          </div>
        </div>
      </body>
    </html>
  )
}
