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

const legalLink =
  "font-medium text-ink-secondary underline underline-offset-2 hover:text-ink-primary"

export function SignupForm({
  next,
  showLegal,
}: {
  /** Has already been through `safeNextPath`. */
  next: string | null
  /**
   * `legalIsPublic()`, asked by the page. Imported here, `lib/company.ts` would be sent to every
   * browser, with details that nobody has published yet.
   */
  showLegal: boolean
}) {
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
        "Contacts, deals, tasks and conversations in one place",
        "Invite your team and decide who may do what",
        "Hosted for you, with nothing to install",
      ]}
    >
      <h1 className="text-[28px] font-light leading-tight tracking-[-0.03em] text-ink-primary">
        Create your workspace
      </h1>
      <p className="mt-1.5 text-sm text-ink-secondary">You can invite your team afterwards.</p>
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
        {showLegal ? (
          <p className="text-center text-[12.5px] leading-relaxed text-ink-muted">
            By creating a workspace you accept the{" "}
            <Link href="/legal/terms" target="_blank" className={legalLink}>
              terms of service
            </Link>{" "}
            and the{" "}
            <Link href="/legal/data-processing" target="_blank" className={legalLink}>
              data processing agreement
            </Link>
            . The{" "}
            <Link href="/legal/privacy" target="_blank" className={legalLink}>
              privacy policy
            </Link>{" "}
            explains how we handle your data.
          </p>
        ) : null}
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
