"use client"

import { useState } from "react"
import { Button, ErrorState, Skeleton } from "@unsealed-crm/ui"
import { CreateWorkspaceForm } from "@/components/create-workspace-form"
import { Monogram } from "@/components/page"
import { problemText } from "@/lib/problem-text"
import { signOut } from "@/lib/sign-out"
import { useCurrentUser } from "@/lib/use-me"
import { openWorkspace, useWorkspaces } from "@/lib/workspaces"
import { AuthError, AuthFooter, AuthHeading, authLinkClass, AuthShell } from "../login/auth-shell"

/**
 * For people who are signed in but in no workspace: they left it, or somebody removed them. They
 * are never moved into another one of theirs without being asked.
 */
export function WorkspaceChooser() {
  const me = useCurrentUser()
  const workspaces = useWorkspaces()
  const [opening, setOpening] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function open(workspaceId: string): Promise<void> {
    setError(null)
    setOpening(workspaceId)
    try {
      await openWorkspace(workspaceId)
    } catch (failure) {
      setError(problemText(failure))
      setOpening(null)
      // They may have been removed from it a moment ago.
      void workspaces.refetch()
    }
  }

  if (me.isError || workspaces.isError) {
    return (
      <AuthShell>
        <ErrorState
          message="We couldn't load your workspaces."
          onRetry={() => void Promise.all([me.refetch(), workspaces.refetch()])}
        />
      </AuthShell>
    )
  }
  if (!me.data || !workspaces.data) {
    return (
      <AuthShell>
        <div className="flex flex-col gap-3" aria-busy="true" aria-label="Loading your workspaces">
          <Skeleton className="h-9 w-56" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="mt-4 h-[60px] w-full rounded-[16px]" />
        </div>
      </AuthShell>
    )
  }

  const { email, canCreateWorkspace } = me.data
  const list = workspaces.data
  return (
    <AuthShell>
      <AuthHeading title={list.length > 0 ? "Choose a workspace" : "You're not in a workspace"}>
        {list.length > 0
          ? "These are the workspaces you can open."
          : `Ask someone on your team to invite ${email}. Then open the link in that invitation.`}
      </AuthHeading>
      <div className="mt-7 flex flex-col gap-3 empty:hidden">
        {list.map((workspace) => (
          <div
            key={workspace.id}
            className="flex items-center gap-3 rounded-[16px] bg-surface-2 p-3"
          >
            <Monogram name={workspace.name} size="sm" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold text-ink-primary">
                {workspace.name}
              </div>
              <div className="text-xs capitalize text-ink-muted">{workspace.role}</div>
            </div>
            <Button
              size="sm"
              aria-label={`Open ${workspace.name}`}
              disabled={opening !== null}
              onClick={() => void open(workspace.id)}
            >
              {opening === workspace.id ? "Opening…" : "Open"}
            </Button>
          </div>
        ))}
        {error ? <AuthError>{error}</AuthError> : null}
      </div>
      {canCreateWorkspace ? (
        <div className="mt-6 border-t border-border pt-5">
          <CreateWorkspaceForm />
        </div>
      ) : null}
      <AuthFooter>
        Signed in as {email}.{" "}
        <button
          type="button"
          className={authLinkClass}
          onClick={() => void signOut().catch((failure) => setError(problemText(failure)))}
        >
          Sign out
        </button>
      </AuthFooter>
    </AuthShell>
  )
}
