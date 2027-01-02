"use client"

import { useState, type FormEvent } from "react"
import Link from "next/link"
import { Button, buttonVariants, Field, TextField } from "@unsealed-crm/ui"
import { ApiError, apiFetch } from "@/lib/api-client"
import { HOME_PATH } from "@/lib/next-path"
import { announceSessionChange } from "@/lib/page-session"
import { problemText } from "@/lib/problem-text"
import { forgetLinkToken, useLinkCheck, useLinkToken } from "@/lib/use-link"
import type { WorkspaceRole } from "@/lib/workspace-access"
import { AuthError, AuthHeading, AuthShell } from "../login/auth-shell"
import { CheckingLink, INCOMPLETE_LINK, isLinkProblem, LinkProblem } from "../login/link-problem"
import { SignInSteps } from "../login/sign-in-steps"

/**
 * Where an invitation leads (specs 04 and 05). What there is to do depends on who opens it, and
 * the API says which it is. Everything happens on this page: its address holds the invitation,
 * and it would be lost on the way to the sign-in page and back.
 */

type InvitationView = {
  workspaceName: string
  role: WorkspaceRole
  /** The invitation is for this address and no other. */
  email: string
  inviterName: string | null
  signedInAs: string | null
  next: "create_account" | "sign_in" | "join" | "switch_account" | "open_workspace"
}

type NewPerson = { name: string; password: string }

/** Somebody signed in or got an account since the page was opened. It then shows the new way on. */
const CHANGED_MEANWHILE = new Set(["INVITE_NEEDS_SIGN_IN", "INVITE_WRONG_ACCOUNT"])

const ROLE_WORDS: Record<WorkspaceRole, string> = {
  owner: "an owner",
  admin: "an admin",
  member: "a member",
  viewer: "a viewer",
}

const strong = "font-semibold text-ink-primary"

export function Invitation() {
  const token = useLinkToken()
  return <OpenInvitation key={token} token={token} />
}

function OpenInvitation({ token }: { token: string | null | undefined }) {
  const link = useLinkCheck<InvitationView>("/api/v1/auth/invitations/check", token)
  const [failure, setFailure] = useState<unknown>(null)
  const [pending, setPending] = useState(false)

  /** Uses the invitation up and opens the workspace. */
  async function join(person?: NewPerson): Promise<void> {
    setFailure(null)
    setPending(true)
    try {
      await apiFetch("/api/v1/auth/invitations/accept", {
        method: "POST",
        body: { token, ...person },
      })
      forgetLinkToken()
      announceSessionChange()
      // The buttons stay busy until the page changes.
      window.location.assign(HOME_PATH)
    } catch (error) {
      if (!isLinkProblem(error)) await link.refetch()
      if (!(error instanceof ApiError && CHANGED_MEANWHILE.has(error.code))) setFailure(error)
      setPending(false)
    }
  }

  async function signOut(): Promise<void> {
    setFailure(null)
    setPending(true)
    try {
      await apiFetch("/api/v1/auth/logout", { method: "POST" })
      announceSessionChange()
      await link.refetch()
    } catch (error) {
      setFailure(error)
    } finally {
      setPending(false)
    }
  }

  const problem = token === null ? INCOMPLETE_LINK : isLinkProblem(failure) ? failure : link.error
  if (problem) {
    return (
      <AuthShell>
        <LinkProblem error={problem} onRetry={() => void link.refetch()}>
          <Link href={HOME_PATH} className={buttonVariants({ size: "lg" })}>
            Open Unsealed CRM
          </Link>
        </LinkProblem>
      </AuthShell>
    )
  }
  if (!link.data) {
    return (
      <AuthShell>
        <CheckingLink />
      </AuthShell>
    )
  }

  const invitation = link.data
  const intro = (
    <AuthHeading title={`Join ${invitation.workspaceName}`}>
      <span className={strong}>{invitation.inviterName ?? "Your team"}</span> invited you as{" "}
      {ROLE_WORDS[invitation.role]}.
    </AuthHeading>
  )
  const problemNote = failure ? <AuthError>{problemText(failure)}</AuthError> : null

  switch (invitation.next) {
    case "create_account":
      return (
        <AuthShell>
          {intro}
          <NewAccountForm
            email={invitation.email}
            pending={pending}
            problem={problemNote}
            onSubmit={(person) => void join(person)}
          />
        </AuthShell>
      )
    case "sign_in":
      return (
        <AuthShell>
          <SignInSteps
            email={invitation.email}
            intro={intro}
            submitLabel="Log in and join"
            onSignedIn={() => join()}
          />
        </AuthShell>
      )
    case "switch_account":
      return (
        <AuthShell>
          <AuthHeading title="This invitation is for someone else">
            It is for <span className={strong}>{invitation.email}</span>, and you are signed in as{" "}
            <span className={strong}>{invitation.signedInAs}</span>.
          </AuthHeading>
          <div className="mt-7 flex flex-col gap-3">
            {problemNote}
            <Button size="lg" disabled={pending} onClick={() => void signOut()}>
              {pending ? "Signing out…" : "Sign out and continue"}
            </Button>
            <Link href={HOME_PATH} className={buttonVariants({ variant: "outline", size: "lg" })}>
              Stay signed in
            </Link>
            <p className="text-[13px] text-ink-muted">
              To join with the address you are using now, ask for an invitation to that address.
            </p>
          </div>
        </AuthShell>
      )
    case "join":
    case "open_workspace": {
      const isMember = invitation.next === "open_workspace"
      return (
        <AuthShell>
          {isMember ? (
            <AuthHeading title={`You're already in ${invitation.workspaceName}`}>
              There is nothing left to do. Your role stays as it is.
            </AuthHeading>
          ) : (
            intro
          )}
          <div className="mt-7 flex flex-col gap-3">
            {problemNote}
            <Button size="lg" disabled={pending} onClick={() => void join()}>
              {pending ? "Opening…" : isMember ? "Open workspace" : "Join workspace"}
            </Button>
            <p className="text-[13px] text-ink-muted">
              You are signed in as <span className={strong}>{invitation.signedInAs}</span>.
            </p>
          </div>
        </AuthShell>
      )
    }
  }
}

function NewAccountForm({
  email,
  pending,
  problem,
  onSubmit,
}: {
  email: string
  pending: boolean
  problem: React.ReactNode
  onSubmit: (person: NewPerson) => void
}) {
  const [name, setName] = useState("")
  const [password, setPassword] = useState("")
  const [isNameless, setIsNameless] = useState(false)
  return (
    <form
      className="mt-7 flex flex-col gap-4"
      onSubmit={(e: FormEvent) => {
        e.preventDefault()
        const typed = name.trim()
        setIsNameless(typed === "")
        if (typed !== "") onSubmit({ name: typed, password })
      }}
    >
      <Field label="Email" htmlFor="invite-email" hint="The address you were invited with.">
        <TextField id="invite-email" type="email" autoComplete="username" readOnly value={email} />
      </Field>
      <Field label="Your name" htmlFor="invite-name">
        <TextField
          id="invite-name"
          autoComplete="name"
          placeholder="Ada Lovelace"
          required
          maxLength={255}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Field label="Choose a password" htmlFor="invite-password">
        <TextField
          id="invite-password"
          type="password"
          autoComplete="new-password"
          placeholder="At least 8 characters"
          required
          minLength={8}
          maxLength={256}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </Field>
      {isNameless ? <AuthError>Enter your name.</AuthError> : problem}
      <Button type="submit" size="lg" className="mt-1 w-full" disabled={pending}>
        {pending ? "Joining…" : "Create account and join"}
      </Button>
    </form>
  )
}
