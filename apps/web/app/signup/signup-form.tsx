"use client"

/**
 * Sign-up form (spec 04). One API call creates the user, the workspace and the owner
 * membership, and signs the new user in.
 */

import { useState, type FormEvent } from "react"
import Link from "next/link"
import { Button, Field, TextField } from "@unsealed-crm/ui"
import { ApiError, apiFetch } from "@/lib/api-client"
import { HOME_PATH, withNext } from "@/lib/next-path"
import { announceSessionChange } from "@/lib/page-session"
import { problemText } from "@/lib/problem-text"
import { AuthError, AuthFooter, AuthHeading, authLinkClass, AuthShell } from "../login/auth-shell"

/** `next` has already been through `safeNextPath`. */
export function SignupForm({ next }: { next: string | null }) {
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  async function onSubmit(e: FormEvent): Promise<void> {
    e.preventDefault()
    if (name.trim() === "") return setError("Enter your name.")
    setError(null)
    setPending(true)
    try {
      await apiFetch("/api/v1/auth/signup", {
        method: "POST",
        body: { name: name.trim(), email: email.trim(), password },
      })
      announceSessionChange()
      // A full page load, for the same reason as on the sign-in page.
      window.location.assign(next ?? HOME_PATH)
    } catch (failure) {
      const taken = failure instanceof ApiError && failure.code === "EMAIL_TAKEN"
      setError(taken ? "An account with this email already exists." : problemText(failure))
      setPending(false)
    }
  }

  return (
    <AuthShell
      headline={
        <>
          Your pipeline,
          <br />
          <span className="font-semibold">on your terms.</span>
        </>
      }
      points={[
        "One account, unlimited pipelines",
        "Bring your team — invite them in a click",
        "Fully hosted — no servers to manage",
      ]}
    >
      <AuthHeading title="Create your workspace">
        One account, unlimited pipelines. Hosted and secured for you.
      </AuthHeading>
      <form className="mt-7 flex flex-col gap-4" onSubmit={onSubmit}>
        <Field label="Name" htmlFor="signup-name">
          <TextField
            id="signup-name"
            placeholder="Ada Lovelace"
            autoComplete="name"
            required
            maxLength={255}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label="Work email" htmlFor="signup-email">
          <TextField
            id="signup-email"
            placeholder="you@company.com"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field label="Password" htmlFor="signup-password">
          <TextField
            id="signup-password"
            placeholder="At least 8 characters"
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        {error ? <AuthError>{error}</AuthError> : null}
        <Button type="submit" size="lg" className="mt-1 w-full" disabled={pending}>
          {pending ? "Creating workspace…" : "Create workspace"}
        </Button>
      </form>
      <AuthFooter>
        Have an account?{" "}
        <Link href={withNext("/login", next)} className={authLinkClass}>
          Log in
        </Link>
      </AuthFooter>
    </AuthShell>
  )
}

/** Not everybody may create a workspace here. An invitation works all the same. */
export function SignupClosed({
  mode,
  next,
}: {
  mode: "invite_only" | "closed"
  next: string | null
}) {
  return (
    <AuthShell>
      <AuthHeading
        title={mode === "invite_only" ? "You need an invitation" : "Sign-ups are closed"}
      >
        {mode === "invite_only"
          ? "New people join by invitation. Ask someone on your team to invite you, then open the link in that invitation."
          : "New workspaces can't be created here. If somebody invited you, open the link in that invitation."}
      </AuthHeading>
      <AuthFooter>
        Have an account?{" "}
        <Link href={withNext("/login", next)} className={authLinkClass}>
          Log in
        </Link>
      </AuthFooter>
    </AuthShell>
  )
}
