"use client"

/**
 * Sign-in form (spec 04: email + password). The API answers with the httpOnly
 * `unsealed_crm_session` cookie.
 */

import { useState, type FormEvent } from "react"
import Link from "next/link"
import { Button, Field, TextField } from "@unsealed-crm/ui"
import { publicApiUrl } from "@/lib/env"
import { HOME_PATH, withNext } from "@/lib/next-path"
import { AuthError, AuthShell } from "./auth-shell"

/**
 * Credential failures are deliberately generic. Everything else is NOT: reporting a 500 or a used
 * up rate limit as "invalid password" sends people hunting for a typo they never made.
 */
function failureMessage(status: number): string {
  if (status === 429) return "Too many attempts. Wait a few minutes, then try again."
  if (status >= 500) return "Something went wrong on our side. Try again in a moment."
  return "Invalid email or password."
}

/** `next` has already been through `safeNextPath`. */
export function LoginForm({ next }: { next: string | null }) {
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  async function onSubmit(e: FormEvent): Promise<void> {
    e.preventDefault()
    setError(null)
    setPending(true)
    try {
      const res = await fetch(`${publicApiUrl()}/api/v1/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email: email.trim(), password }),
      })
      if (!res.ok) {
        setError(failureMessage(res.status))
        setPending(false)
        return
      }
      // A full page load: answers fetched while signed out, or by whoever used this tab before,
      // must not survive into the new session. The button stays busy until the page changes.
      window.location.assign(next ?? HOME_PATH)
    } catch {
      setError("We can't reach Unsealed CRM. Check your connection and try again.")
      setPending(false)
    }
  }

  return (
    <AuthShell
      headline={
        <>
          Every customer.
          <br />
          <span className="font-semibold">One calm place.</span>
        </>
      }
      points={[
        "Pipeline, inbox and tasks in one workspace",
        "Wax, an AI assistant that proposes — you approve",
        "Your data stays private and secure",
      ]}
    >
      <h1 className="text-[28px] font-light leading-tight tracking-[-0.03em] text-ink-primary">
        Log in to Unsealed CRM
      </h1>
      <p className="mt-1.5 text-sm text-ink-secondary">Welcome back to your workspace.</p>
      <form className="mt-7 flex flex-col gap-4" onSubmit={onSubmit}>
        <Field label="Email" htmlFor="login-email">
          <TextField
            id="login-email"
            placeholder="you@company.com"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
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
        {error ? <AuthError>{error}</AuthError> : null}
        <Button type="submit" size="lg" className="mt-1 w-full" disabled={pending}>
          {pending ? "Logging in…" : "Log in"}
        </Button>
      </form>
      <p className="mt-6 border-t border-border pt-5 text-center text-sm text-ink-secondary">
        No account?{" "}
        <Link
          href={withNext("/signup", next)}
          className="font-semibold text-ink-primary underline-offset-4 hover:underline"
        >
          Sign up
        </Link>
      </p>
    </AuthShell>
  )
}
