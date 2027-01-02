"use client"

import { useState, type FormEvent } from "react"
import Link from "next/link"
import { Button, Field, TextField } from "@unsealed-crm/ui"
import { apiFetch } from "@/lib/api-client"
import { problemText } from "@/lib/problem-text"
import { AuthError, AuthFooter, AuthHeading, authLinkClass, AuthShell } from "../login/auth-shell"

/** Asks for a reset link. The answer is the same for every address, known or not. */
export function ForgotPasswordForm({ mailDelivers }: { mailDelivers: boolean }) {
  const [email, setEmail] = useState("")
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  async function onSubmit(e: FormEvent): Promise<void> {
    e.preventDefault()
    setError(null)
    setPending(true)
    try {
      const address = email.trim()
      await apiFetch("/api/v1/auth/password/forgot", { method: "POST", body: { email: address } })
      setSentTo(address)
    } catch (failure) {
      setError(problemText(failure))
    } finally {
      setPending(false)
    }
  }

  return (
    <AuthShell>
      {!mailDelivers ? (
        <AuthHeading title="Ask your administrator">
          Email is not set up here, so we can&rsquo;t send you a link to choose a new password.
        </AuthHeading>
      ) : sentTo !== null ? (
        <div role="status">
          <AuthHeading title="Check your email">
            If <span className="font-semibold text-ink-primary">{sentTo}</span> has an account, a
            link to choose a new password is on its way. It works once, for one hour. Nothing there?
            Look in your spam folder, or check the address.
          </AuthHeading>
          <Button
            variant="outline"
            size="lg"
            className="mt-7 w-full"
            onClick={() => setSentTo(null)}
          >
            Try another address
          </Button>
        </div>
      ) : (
        <>
          <AuthHeading title="Reset your password">
            Enter the email you sign in with. We&rsquo;ll send you a link to choose a new password.
          </AuthHeading>
          <form className="mt-7 flex flex-col gap-4" onSubmit={onSubmit}>
            <Field label="Email" htmlFor="forgot-email">
              <TextField
                id="forgot-email"
                placeholder="you@company.com"
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </Field>
            {error ? <AuthError>{error}</AuthError> : null}
            <Button type="submit" size="lg" className="mt-1 w-full" disabled={pending}>
              {pending ? "Sending…" : "Send link"}
            </Button>
          </form>
        </>
      )}
      <AuthFooter>
        <Link href="/login" className={authLinkClass}>
          Back to log in
        </Link>
      </AuthFooter>
    </AuthShell>
  )
}
