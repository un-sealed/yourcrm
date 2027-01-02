"use client"

import { Button } from "@unsealed-crm/ui"
import { ApiError } from "@/lib/api-client"
import { problemText, whatToDo } from "@/lib/problem-text"
import { AuthHeading } from "./auth-shell"

/** What is wrong with a link from an email. The API's message says what to do about it. */
const TITLES: Record<string, string> = {
  LINK_UNKNOWN: "This link doesn't work",
  LINK_USED: "This link was already used",
  LINK_EXPIRED: "This link has expired",
  LINK_REPLACED: "There is a newer link",
  INVITE_REVOKED: "This invitation was withdrawn",
}

/** For a link that was cut off, which is not even worth a request. */
export const INCOMPLETE_LINK = new ApiError(
  "LINK_UNKNOWN",
  "Part of it is missing. Open the whole link from the email.",
  404,
)

/** A link that is no good, as opposed to one that could not be checked right now. */
export function isLinkProblem(error: unknown): boolean {
  return error instanceof ApiError && (error.code in TITLES || error.code === "VALIDATION_ERROR")
}

export function LinkProblem({
  error,
  onRetry,
  children,
}: {
  error: unknown
  onRetry: () => void
  /** Ways on from here, for a link that is no good. */
  children: React.ReactNode
}) {
  if (!isLinkProblem(error)) {
    return (
      <>
        <AuthHeading title="We couldn't check your link">{problemText(error)}</AuthHeading>
        <Button size="lg" className="mt-7 w-full" onClick={onRetry}>
          Try again
        </Button>
      </>
    )
  }
  const { code, message } = error as ApiError
  const title = TITLES[code]
  return (
    <>
      {title && error !== INCOMPLETE_LINK ? (
        <AuthHeading title={title}>{whatToDo(message)}</AuthHeading>
      ) : (
        // The token did not even look like one of ours.
        <AuthHeading title={TITLES.LINK_UNKNOWN!}>{INCOMPLETE_LINK.message}</AuthHeading>
      )}
      <div className="mt-7 flex flex-col gap-3">{children}</div>
    </>
  )
}

/** While the link is looked at. Keeps the card from jumping. */
export function CheckingLink() {
  return (
    <div className="flex min-h-[180px] items-center justify-center" role="status">
      <p className="text-sm text-ink-muted">Checking your link…</p>
    </div>
  )
}
