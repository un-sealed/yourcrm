"use client"

import { useState } from "react"
import Link from "next/link"
import { Button, buttonVariants } from "@unsealed-crm/ui"
import { apiFetch } from "@/lib/api-client"
import { HOME_PATH } from "@/lib/next-path"
import { problemText } from "@/lib/problem-text"
import { forgetLinkToken, useLinkCheck, useLinkToken } from "@/lib/use-link"
import { AuthError, AuthHeading, AuthShell } from "../login/auth-shell"
import { CheckingLink, INCOMPLETE_LINK, isLinkProblem, LinkProblem } from "../login/link-problem"

type EmailLink = {
  email: string
  /** The address replaces another one, as opposed to being confirmed for the first time. */
  change: boolean
}

/** Where the link in a "confirm your email" mail leads. */
export function VerifyEmail() {
  const token = useLinkToken()
  return <Confirmation key={token} token={token} />
}

function Confirmation({ token }: { token: string | null | undefined }) {
  const link = useLinkCheck<EmailLink>("/api/v1/auth/email/check", token)
  const [confirmed, setConfirmed] = useState<EmailLink | null>(null)
  const [failure, setFailure] = useState<unknown>(null)
  const [pending, setPending] = useState(false)

  async function confirm(): Promise<void> {
    setFailure(null)
    setPending(true)
    try {
      setConfirmed(
        await apiFetch<EmailLink>("/api/v1/auth/email/confirm", {
          method: "POST",
          body: { token },
        }),
      )
      forgetLinkToken()
    } catch (error) {
      setFailure(error)
    } finally {
      setPending(false)
    }
  }

  const problem = token === null ? INCOMPLETE_LINK : isLinkProblem(failure) ? failure : link.error
  return (
    <AuthShell>
      {confirmed ? (
        <div role="status">
          <AuthHeading title={confirmed.change ? "Your email is changed" : "Email confirmed"}>
            {confirmed.change ? "From now on you sign in with " : "Thank you. You're all set with "}
            <span className="font-semibold text-ink-primary">{confirmed.email}</span>.
          </AuthHeading>
          <Link
            href={HOME_PATH}
            className={buttonVariants({ size: "lg", className: "mt-7 w-full" })}
          >
            Continue
          </Link>
        </div>
      ) : problem ? (
        <LinkProblem error={problem} onRetry={() => void link.refetch()}>
          <Link href={HOME_PATH} className={buttonVariants({ size: "lg" })}>
            Open Unsealed CRM
          </Link>
          <p className="text-[13px] text-ink-muted">
            If your address still needs confirming, you can ask for a new link there.
          </p>
        </LinkProblem>
      ) : !link.data ? (
        <CheckingLink />
      ) : (
        <>
          <AuthHeading title={link.data.change ? "Confirm your new email" : "Confirm your email"}>
            {link.data.change ? "You'll sign in with " : "Is this your address? "}
            <span className="font-semibold text-ink-primary">{link.data.email}</span>
            {link.data.change ? " from then on." : null}
          </AuthHeading>
          <div className="mt-7 flex flex-col gap-4">
            {failure ? <AuthError>{problemText(failure)}</AuthError> : null}
            <Button size="lg" className="w-full" disabled={pending} onClick={() => void confirm()}>
              {pending ? "Confirming…" : "Confirm email"}
            </Button>
          </div>
        </>
      )}
    </AuthShell>
  )
}
