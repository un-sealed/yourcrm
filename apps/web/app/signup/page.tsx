"use client"

/**
 * Signup page (Wave-1 auth, spec 04). Creates the user + workspace + owner
 * membership in one API call; the API sets the session cookie on success.
 * Until the platform-seams agent mounts `POST /api/v1/auth/signup`,
 * submissions surface the API error state below.
 */

import { useState, type FormEvent } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Button, Field, TextField } from "@unsealed-crm/ui"
import { getClientEnv } from "@/lib/env"
import { AuthError, AuthShell } from "../login/auth-shell"

export default function SignupPage() {
  const router = useRouter()
  const [name, setName] = useState("")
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
      const res = await fetch(`${NEXT_PUBLIC_API_URL}/api/v1/auth/signup`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ name: name.trim(), email: email.trim(), password }),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: { code?: string; message?: string }
        } | null
        setError(
          body?.error?.code === "EMAIL_TAKEN"
            ? "An account with this email already exists."
            : (body?.error?.message ?? "Could not create your workspace."),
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
      <h1 className="text-[28px] font-light leading-tight tracking-[-0.03em] text-ink-primary">
        Create your workspace
      </h1>
      <p className="mt-1.5 text-sm text-ink-secondary">
        One account, unlimited pipelines. Hosted and secured for you.
      </p>
      <form className="mt-7 flex flex-col gap-4" onSubmit={onSubmit}>
        <Field label="Name" htmlFor="signup-name">
          <TextField
            id="signup-name"
            placeholder="Ada Lovelace"
            autoComplete="name"
            required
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
      <p className="mt-6 border-t border-border pt-5 text-center text-sm text-ink-secondary">
        Have an account?{" "}
        <Link
          href="/login"
          className="font-semibold text-ink-primary underline-offset-4 hover:underline"
        >
          Log in
        </Link>
      </p>
    </AuthShell>
  )
}
