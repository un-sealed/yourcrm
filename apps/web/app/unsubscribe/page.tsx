"use client"

/**
 * Public unsubscribe landing page (spec 24-marketing, P0). Every marketing
 * send carries a link here with `?token=<unsubscribe_token>` — no login,
 * no workspace context, matching `/login` and `/signup` as the other public
 * routes outside `/app`. Possession of the token is the authorization; see
 * `packages/crm/src/marketing/consent-service.ts` for why this one action
 * does not go through the normal session/permission gate.
 */

import { useEffect, useState, type FormEvent } from "react"
import { useSearchParams } from "next/navigation"
import { Button } from "@unsealed-crm/ui"
import { ApiError, apiFetchRaw } from "@/lib/api-client"
import { BrandMark } from "@/components/brand-mark"

type Status = "idle" | "pending" | "done" | "error"

/** `status` is 0 when there was no answer at all. */
function failureMessage(status: number): string {
  // 400: not a token of ours, for example because a mail program cut the link short.
  if (status === 400 || status === 404) {
    return "This unsubscribe link has already been used or is no longer valid."
  }
  if (status === 0) return "Could not reach the server. Please try again."
  return "Something went wrong. Please try again in a moment."
}

export default function UnsubscribePage() {
  const searchParams = useSearchParams()
  const token = searchParams.get("token") ?? ""
  const [status, setStatus] = useState<Status>("idle")
  const [message, setMessage] = useState<string | null>(null)

  const submit = async (event?: FormEvent) => {
    event?.preventDefault()
    if (token.trim() === "") {
      setStatus("error")
      setMessage("This unsubscribe link is missing its token.")
      return
    }
    setStatus("pending")
    try {
      await apiFetchRaw("/api/v1/marketing/unsubscribe", {
        method: "POST",
        body: { token: token.trim() },
      })
      setStatus("done")
    } catch (error) {
      setStatus("error")
      setMessage(failureMessage(error instanceof ApiError ? error.status : 0))
    }
  }

  // Unsubscribing is a one-click action from an email link: submit once on
  // load rather than making the recipient find a button.
  useEffect(() => {
    void submit()
    // `submit` reads `token` fresh from `searchParams` on every render;
    // depending on `token` alone (not the closed-over `submit`) is
    // intentional so this only fires once per link, not once per render.
  }, [token])

  const glyph =
    status === "done" ? (
      <span className="flex h-14 w-14 items-center justify-center rounded-full bg-good-soft text-xl font-bold text-good">
        ✓
      </span>
    ) : status === "error" ? (
      <span className="flex h-14 w-14 items-center justify-center rounded-full bg-bad-soft text-xl font-bold text-bad">
        !
      </span>
    ) : (
      <span className="flex h-14 w-14 items-center justify-center rounded-full bg-surface-2">
        <span className="h-6 w-6 animate-spin rounded-full border-2 border-border border-t-brand" />
      </span>
    )

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center px-4 py-10">
      <div className="mb-6 flex items-center gap-2.5">
        <BrandMark className="h-9 w-9" />
        <span className="text-[16px] font-semibold text-ink-primary">Unsealed CRM</span>
      </div>
      <div className="flex w-full flex-col items-center rounded-card bg-surface-1 px-6 py-10 text-center shadow-card sm:px-8">
        <span aria-hidden="true">{glyph}</span>
        {status === "pending" || status === "idle" ? (
          <>
            <h1 className="mt-5 text-[26px] font-light tracking-[-0.03em] text-ink-primary">
              Unsubscribing…
            </h1>
            <p className="mt-2 text-sm text-ink-secondary">One moment.</p>
          </>
        ) : null}
        {status === "done" ? (
          <>
            <h1 className="mt-5 text-[26px] font-light tracking-[-0.03em] text-ink-primary">
              You&apos;re unsubscribed
            </h1>
            <p className="mt-2 text-sm text-ink-secondary">
              You will not receive marketing emails from this workspace going forward.
            </p>
          </>
        ) : null}
        {status === "error" ? (
          <>
            <h1 className="mt-5 text-[26px] font-light tracking-[-0.03em] text-ink-primary">
              Could not unsubscribe
            </h1>
            <p role="alert" className="mt-2 text-sm font-medium text-bad">
              {message}
            </p>
            <Button type="button" className="mt-6" onClick={() => void submit()}>
              Try again
            </Button>
          </>
        ) : null}
      </div>
    </div>
  )
}
