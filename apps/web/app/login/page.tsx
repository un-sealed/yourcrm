"use client"

/**
 * Login page (Wave-1 auth, spec 04: email+password only).
 * Posts the `@unsealed-crm/auth` login contract to the API; the API sets the
 * httpOnly `unsealed_crm_session` cookie. Until the platform-seams agent mounts
 * `POST /api/v1/auth/login`, submissions surface the API error state below.
 */

import { useState, type FormEvent } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Button, Field, TextField } from "@unsealed-crm/ui"
import { getClientEnv } from "@/lib/env"
import { AuthError, AuthShell } from "./auth-shell"

export default function LoginPage() {
  const router = useRouter()
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  async function onSubmit(e: FormEvent): Promise<void> {
    e.preventDefault()
    setError(null)
    setPending(true)
    try {
      const { NEXT_PUBLIC_API_URL } = getClientEnv()
      const res = await fetch(`${NEXT_PUBLIC_API_URL}/api/v1/auth/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email: email.trim(), password }),
      })
      if (!res.ok) {
        // Credential failures are deliberately generic. Server faults are
        // NOT: reporting a 500 as "invalid password" sends people hunting
        // for a typo when the API is actually misconfigured or down.
        setError(
          res.status >= 500
            ? "The server hit an error. Check the API logs and try again."
            : "Invalid email or password.",
        )
        return
      }
      router.push("/app/dashboard")
      router.refresh()
    } catch {
      setError("Could not reach the API. Is it running?")
    } finally {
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
          href="/signup"
          className="font-semibold text-ink-primary underline-offset-4 hover:underline"
        >
          Sign up
        </Link>
      </p>
    </AuthShell>
  )
}
