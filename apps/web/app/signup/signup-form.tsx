"use client"

/**
 * Sign-up form (spec 04). One API call creates the user, the workspace and the owner
 * membership, and signs the new user in.
 */

import { useState, type FormEvent } from "react"
import Link from "next/link"
import { Button, Field, TextField } from "@unsealed-crm/ui"
import { publicApiUrl } from "@/lib/env"
import { HOME_PATH, withNext } from "@/lib/next-path"
import { AuthError, AuthShell } from "../login/auth-shell"

/** `next` has already been through `safeNextPath`. */
export function SignupForm({ next }: { next: string | null }) {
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
      const res = await fetch(`${publicApiUrl()}/api/v1/auth/signup`, {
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
        setPending(false)
        return
      }
      // A full page load, for the same reason as on the sign-in page.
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
          href={withNext("/login", next)}
          className="font-semibold text-ink-primary underline-offset-4 hover:underline"
        >
          Log in
        </Link>
      </p>
    </AuthShell>
  )
}
