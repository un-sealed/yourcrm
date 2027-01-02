"use client"

import { useState, type FormEvent } from "react"
import Link from "next/link"
import { Button, Field, TextField } from "@unsealed-crm/ui"
import { ApiError, apiFetch } from "@/lib/api-client"
import { announceSessionChange } from "@/lib/page-session"
import { problemText } from "@/lib/problem-text"
import { AuthError, AuthHeading, authLinkClass } from "./auth-shell"

/**
 * Signing in (spec 04): email and password, then a code for people who turned two-step sign-in
 * on. The API sets the httpOnly `unsealed_crm_session` cookie after the last step, and nothing
 * before it opens anything.
 *
 * An invitation uses this as well. There the person has to stay on the page, because its
 * address holds the invitation.
 */

type PasswordAnswer = { codeNeeded?: false } | { codeNeeded: true; challenge: string }

type Props = {
  /** Shown above the first step. */
  intro: React.ReactNode
  /** Shown below the first step. */
  footer?: React.ReactNode
  /** Given when only this account will do. */
  email?: string
  submitLabel?: string
  /** The session is there. Rejects with what to tell the person. */
  onSignedIn: () => void | Promise<void>
}

export function SignInSteps(props: Props) {
  const [email, setEmail] = useState(props.email ?? "")
  const [challenge, setChallenge] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function signedIn(): Promise<void> {
    announceSessionChange()
    await props.onSignedIn()
  }

  if (challenge !== null) {
    return (
      <CodeStep
        challenge={challenge}
        onSignedIn={signedIn}
        onStartOver={(reason) => {
          setError(reason)
          setChallenge(null)
        }}
      />
    )
  }
  return (
    <PasswordStep
      {...props}
      email={email}
      emailIsFixed={props.email !== undefined}
      onEmail={setEmail}
      error={error}
      onError={setError}
      onCodeNeeded={setChallenge}
      onSignedIn={signedIn}
    />
  )
}

/** Never says which of the two was wrong, or the form would tell strangers who has an account. */
function passwordProblem(error: unknown): string {
  const refused = error instanceof ApiError && error.status < 500 && error.status !== 429
  return refused ? "Invalid email or password." : problemText(error)
}

function PasswordStep({
  intro,
  footer,
  email,
  emailIsFixed,
  onEmail,
  submitLabel = "Log in",
  error,
  onError,
  onCodeNeeded,
  onSignedIn,
}: Omit<Props, "email"> & {
  email: string
  emailIsFixed: boolean
  onEmail: (email: string) => void
  error: string | null
  onError: (message: string | null) => void
  onCodeNeeded: (challenge: string) => void
}) {
  const [password, setPassword] = useState("")
  const [pending, setPending] = useState(false)

  async function onSubmit(e: FormEvent): Promise<void> {
    e.preventDefault()
    onError(null)
    setPending(true)
    let answer: PasswordAnswer
    try {
      answer = await apiFetch<PasswordAnswer>("/api/v1/auth/login", {
        method: "POST",
        body: { email: email.trim(), password },
      })
    } catch (failure) {
      onError(passwordProblem(failure))
      setPending(false)
      return
    }
    if (answer.codeNeeded) return onCodeNeeded(answer.challenge)
    try {
      // The button stays busy until the page changes.
      await onSignedIn()
    } catch (failure) {
      onError(problemText(failure))
      setPending(false)
    }
  }

  return (
    <>
      {intro}
      <form className="mt-7 flex flex-col gap-4" onSubmit={onSubmit}>
        <Field label="Email" htmlFor="login-email">
          <TextField
            id="login-email"
            placeholder="you@company.com"
            type="email"
            autoComplete="username"
            required
            readOnly={emailIsFixed}
            value={email}
            onChange={(e) => onEmail(e.target.value)}
          />
        </Field>
        <div className="flex flex-col gap-2">
          <Field label="Password" htmlFor="login-password">
            <TextField
              id="login-password"
              placeholder="Password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <Link href="/forgot-password" className={`self-end text-[13px] ${authLinkClass}`}>
            Forgot password?
          </Link>
        </div>
        {error ? <AuthError>{error}</AuthError> : null}
        <Button type="submit" size="lg" className="mt-1 w-full" disabled={pending}>
          {pending ? "Logging in…" : submitLabel}
        </Button>
      </form>
      {footer}
    </>
  )
}

function CodeStep({
  challenge,
  onSignedIn,
  onStartOver,
}: {
  challenge: string
  onSignedIn: () => Promise<void>
  onStartOver: (reason: string | null) => void
}) {
  const [kind, setKind] = useState<"app" | "recovery">("app")
  const [code, setCode] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  async function onSubmit(e: FormEvent): Promise<void> {
    e.preventDefault()
    setError(null)
    setPending(true)
    try {
      await apiFetch("/api/v1/auth/login/code", { method: "POST", body: { challenge, code } })
      await onSignedIn()
    } catch (failure) {
      // Too late, or too many tries. The password has to be typed again.
      if (failure instanceof ApiError && failure.code === "SIGN_IN_AGAIN") {
        return onStartOver(failure.message)
      }
      setError(problemText(failure))
      setCode("")
      setPending(false)
    }
  }

  const recovery = kind === "recovery"
  return (
    <>
      <AuthHeading title={recovery ? "Enter a recovery code" : "Enter your code"}>
        {recovery
          ? "Use one of the codes you saved when you turned on two-step sign-in. Each works once."
          : "Open your authenticator app and type the 6-digit code for Unsealed CRM."}
      </AuthHeading>
      <form className="mt-7 flex flex-col gap-4" onSubmit={onSubmit}>
        <Field label={recovery ? "Recovery code" : "Code"} htmlFor="login-code">
          <TextField
            key={kind}
            id="login-code"
            autoFocus
            required
            minLength={6}
            inputMode={recovery ? "text" : "numeric"}
            autoComplete={recovery ? "off" : "one-time-code"}
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
        </Field>
        {error ? <AuthError>{error}</AuthError> : null}
        <Button type="submit" size="lg" className="mt-1 w-full" disabled={pending}>
          {pending ? "Logging in…" : "Log in"}
        </Button>
      </form>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5 text-sm">
        <button
          type="button"
          className={authLinkClass}
          onClick={() => {
            setKind(recovery ? "app" : "recovery")
            setCode("")
            setError(null)
          }}
        >
          {recovery ? "Use your app instead" : "Use a recovery code"}
        </button>
        <button type="button" className={authLinkClass} onClick={() => onStartOver(null)}>
          Back
        </button>
      </div>
    </>
  )
}
