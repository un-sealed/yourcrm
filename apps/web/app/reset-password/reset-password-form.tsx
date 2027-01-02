"use client"

import { useState, type FormEvent } from "react"
import Link from "next/link"
import { Button, buttonVariants, Field, TextField } from "@unsealed-crm/ui"
import { apiFetch } from "@/lib/api-client"
import { announceSessionChange } from "@/lib/page-session"
import { problemText } from "@/lib/problem-text"
import { forgetLinkToken, useLinkCheck, useLinkToken } from "@/lib/use-link"
import { AuthError, AuthFooter, AuthHeading, authLinkClass, AuthShell } from "../login/auth-shell"
import { CheckingLink, INCOMPLETE_LINK, isLinkProblem, LinkProblem } from "../login/link-problem"

/** Where the link in a "reset your password" email leads. */
export function ResetPasswordForm() {
  const token = useLinkToken()
  return <NewPassword key={token} token={token} />
}

function NewPassword({ token }: { token: string | null | undefined }) {
  const link = useLinkCheck<{ email: string }>("/api/v1/auth/password/check", token)
  const [password, setPassword] = useState("")
  const [done, setDone] = useState(false)
  const [failure, setFailure] = useState<unknown>(null)
  const [pending, setPending] = useState(false)

  async function onSubmit(e: FormEvent): Promise<void> {
    e.preventDefault()
    setFailure(null)
    setPending(true)
    try {
      await apiFetch("/api/v1/auth/password/reset", { method: "POST", body: { token, password } })
      setDone(true)
      forgetLinkToken()
      // Every session has ended, the one in this browser's other tabs included.
      announceSessionChange()
    } catch (error) {
      setFailure(error)
      setPending(false)
    }
  }

  const problem = token === null ? INCOMPLETE_LINK : isLinkProblem(failure) ? failure : link.error
  return (
    <AuthShell>
      {done ? (
        <div role="status">
          <AuthHeading title="Your password is changed">
            For your safety we signed you out everywhere. Log in with your new password.
          </AuthHeading>
          <Link href="/login" className={buttonVariants({ size: "lg", className: "mt-7 w-full" })}>
            Log in
          </Link>
        </div>
      ) : problem ? (
        <LinkProblem error={problem} onRetry={() => void link.refetch()}>
          <Link href="/forgot-password" className={buttonVariants({ size: "lg" })}>
            Send me a new link
          </Link>
        </LinkProblem>
      ) : !link.data ? (
        <CheckingLink />
      ) : (
        <>
          <AuthHeading title="Choose a new password">
            For <span className="font-semibold text-ink-primary">{link.data.email}</span>
          </AuthHeading>
          <form className="mt-7 flex flex-col gap-4" onSubmit={onSubmit}>
            {/* Tells a password manager which account the new password is for. */}
            <input type="email" autoComplete="username" value={link.data.email} readOnly hidden />
            <Field label="New password" htmlFor="reset-password">
              <TextField
                id="reset-password"
                placeholder="At least 8 characters"
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                maxLength={256}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </Field>
            {failure ? <AuthError>{problemText(failure)}</AuthError> : null}
            <Button type="submit" size="lg" className="mt-1 w-full" disabled={pending}>
              {pending ? "Saving…" : "Save new password"}
            </Button>
          </form>
        </>
      )}
      {done ? null : (
        <AuthFooter>
          <Link href="/login" className={authLinkClass}>
            Back to log in
          </Link>
        </AuthFooter>
      )}
    </AuthShell>
  )
}
