"use client"

import { Suspense, useEffect, useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { Skeleton } from "@unsealed-crm/ui"
import { exchangePortalToken } from "../portal-client"

/**
 * Magic-link landing page: `/portal/verify?token=…`.
 *
 * The token travels in the URL exactly once and is exchanged immediately for
 * an httpOnly cookie, then replaced in history so it does not linger in the
 * address bar or in a shared screenshot. The exchange is single-use
 * server-side, so a link that is opened twice (a prefetching mail client,
 * a second tab) fails closed with the same message as an expired one.
 */
function VerifyPortalToken() {
  const router = useRouter()
  const params = useSearchParams()
  const token = params?.get("token") ?? ""
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (token === "") {
      setFailed(true)
      return
    }
    let cancelled = false
    const controller = new AbortController()
    void exchangePortalToken(token, controller.signal)
      .then(() => {
        if (cancelled) return
        // Drop the token from the URL before navigating on.
        window.history.replaceState(null, "", "/portal/verify")
        router.replace("/portal")
      })
      .catch(() => {
        if (!cancelled) setFailed(true)
      })
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [router, token])

  if (failed) {
    return (
      <div className="flex flex-col items-center gap-3 text-center" role="alert">
        <span
          aria-hidden="true"
          className="flex h-12 w-12 items-center justify-center rounded-full bg-bad-soft text-lg font-bold text-bad"
        >
          !
        </span>
        <h1 className="mt-2 text-[24px] font-light tracking-[-0.03em] text-ink-primary">
          This link no longer works
        </h1>
        <p className="text-sm text-ink-secondary">
          Sign-in links can only be used once and expire after 15 minutes.
        </p>
        <Link
          href="/portal/login"
          className="mt-3 inline-flex h-11 items-center rounded-pill bg-brand px-5 text-sm font-semibold text-surface-1 transition-colors hover:bg-brand-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong focus-visible:ring-offset-2"
        >
          Request a new link
        </Link>
      </div>
    )
  }

  return (
    <div className="flex flex-col items-center gap-3 text-center" aria-busy="true">
      <span className="flex h-12 w-12 items-center justify-center rounded-full bg-surface-2">
        <span className="h-6 w-6 animate-spin rounded-full border-2 border-border border-t-brand" />
      </span>
      <h1 className="mt-2 text-[24px] font-light tracking-[-0.03em] text-ink-primary">
        Signing you in…
      </h1>
      <Skeleton className="h-4 w-48" />
    </div>
  )
}

export default function PortalVerifyPage() {
  return (
    <Suspense fallback={<Skeleton className="mx-auto h-6 w-40" />}>
      <VerifyPortalToken />
    </Suspense>
  )
}
