"use client"

import { useState } from "react"
import Link from "next/link"
import {
  Dialog,
  Menu,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  Skeleton,
  cn,
  toast,
} from "@unsealed-crm/ui"
import { ACCOUNT_PATH, WORKSPACES_PATH } from "@/lib/next-path"
import { problemText } from "@/lib/problem-text"
import { signOut } from "@/lib/sign-out"
import type { PermissionAction } from "@/lib/workspace-access"
import { useCurrentUser, useWorkspaceAccess } from "@/lib/use-me"
import { openWorkspace, useWorkspaces } from "@/lib/workspaces"
import { CreateWorkspaceForm } from "./create-workspace-form"

/**
 * Who is signed in — the chip at the right end of the topbar (avatar, name,
 * email), opening a small menu with their account, their workspaces, settings
 * and sign out. Below `lg` the chip collapses to the avatar alone; the name
 * moves into its label.
 */
export function UserMenu() {
  const me = useCurrentUser()
  const access = useWorkspaceAccess()

  const [creating, setCreating] = useState(false)

  function onSignOut(): void {
    signOut().catch(() =>
      toast({
        title: "You are still signed in",
        description: "Signing out didn't work. Check your connection and try again.",
        tone: "error",
      }),
    )
  }

  if (me.isPending) {
    return (
      <span
        aria-label="Loading account"
        className="h-11 w-11 animate-pulse rounded-full bg-surface-1 lg:w-48"
      />
    )
  }

  if (me.isError) {
    return (
      <button
        type="button"
        onClick={() => void me.refetch()}
        className="flex h-11 items-center rounded-pill bg-surface-1 px-4 text-sm font-medium text-ink-primary transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
      >
        Reload account
      </button>
    )
  }

  const user = me.data
  if (!user) {
    return (
      <Link
        href="/login"
        className="flex h-11 items-center rounded-pill bg-surface-1 px-4 text-sm font-medium text-ink-primary transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
      >
        Log in
      </Link>
    )
  }

  const initial = user.name.charAt(0).toUpperCase()

  return (
    <>
      <Menu
        label="Account"
        align="end"
        className="w-64"
        trigger={(props, open) => (
          <button
            type="button"
            {...props}
            aria-label={`Account menu for ${user.name}`}
            className="flex h-11 items-center gap-2.5 rounded-pill bg-surface-1 p-1 transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong lg:pr-3"
          >
            <span
              aria-hidden="true"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-volt text-sm font-bold text-volt-ink"
            >
              {initial}
            </span>
            <span className="hidden min-w-0 max-w-[148px] text-left lg:block">
              <span className="block truncate text-[13px] font-semibold leading-tight text-ink-primary">
                {user.name}
              </span>
              <span className="block truncate text-[11px] leading-tight text-ink-muted">
                {user.email}
              </span>
            </span>
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className={cn(
                "hidden h-4 w-4 text-ink-muted transition-transform lg:block",
                open && "rotate-180",
              )}
            >
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
        )}
      >
        <div className="mb-1.5 flex items-center gap-3 rounded-[16px] bg-surface-2 p-2.5">
          <span
            aria-hidden="true"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-volt text-[15px] font-bold text-volt-ink"
          >
            {initial}
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold text-ink-primary">
              {user.name}
            </span>
            <span className="block truncate text-xs text-ink-muted">{user.email}</span>
            <span className="block truncate text-xs capitalize text-ink-muted">
              Workspace {access.role}
              {user.isSystemAdmin ? " · System admin" : ""}
            </span>
          </span>
        </div>
        <MenuItem as={Link} href={ACCOUNT_PATH} icon={<PersonIcon />}>
          Your account
        </MenuItem>
        {ACCOUNT_LINKS.filter(
          (link) => link.requires === undefined || access.can(link.requires),
        ).map((link) => (
          <MenuItem key={link.href} as={Link} href={link.href} icon={link.icon}>
            {link.label}
          </MenuItem>
        ))}
        {user.isSystemAdmin ? (
          <MenuItem
            as={Link}
            href="/admin"
            icon={<SystemAdminIcon />}
            description="AI provider and installation settings"
          >
            System admin
          </MenuItem>
        ) : null}
        {user.workspaceCount > 1 || user.canCreateWorkspace ? (
          <>
            <MenuSeparator />
            <MenuLabel>Workspaces</MenuLabel>
            {user.workspaceCount > 1 ? <WorkspaceItems /> : null}
            {user.canCreateWorkspace ? (
              <MenuItem icon={<PlusIcon />} onSelect={() => setCreating(true)}>
                Create a workspace
              </MenuItem>
            ) : null}
          </>
        ) : null}
        <MenuSeparator />
        <MenuItem tone="danger" icon={<SignOutIcon />} onSelect={onSignOut}>
          Sign out
        </MenuItem>
      </Menu>
      <Dialog
        open={creating}
        onOpenChange={setCreating}
        title="Create a workspace"
        description="A separate place with its own records, people and settings. You will be its owner."
      >
        <CreateWorkspaceForm />
      </Dialog>
    </>
  )
}

/** Loads when the menu opens. Most people are in one workspace and never need it. */
function WorkspaceItems() {
  const workspaces = useWorkspaces()

  function onOpen(workspaceId: string): void {
    openWorkspace(workspaceId).catch((error: unknown) => {
      toast({
        title: "You are still in the same workspace",
        description: problemText(error),
        tone: "error",
      })
      void workspaces.refetch()
    })
  }

  if (workspaces.isError) {
    return (
      <MenuItem as={Link} href={WORKSPACES_PATH} icon={<WorkspaceIcon />}>
        Choose another one
      </MenuItem>
    )
  }
  if (!workspaces.data) {
    return <Skeleton className="mx-2 my-1.5 h-8 rounded-pill" aria-label="Loading workspaces" />
  }
  return workspaces.data.map((workspace) => (
    <MenuItem
      key={workspace.id}
      icon={workspace.current ? <CheckIcon /> : <WorkspaceIcon />}
      description={workspace.current ? "You are here" : undefined}
      onSelect={() => {
        if (!workspace.current) onOpen(workspace.id)
      }}
    >
      {workspace.name}
    </MenuItem>
  ))
}

function Glyph({ children }: { children: React.ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  )
}

function PersonIcon() {
  return (
    <Glyph>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 20c1.2-3.6 4.2-5.5 8-5.5s6.8 1.9 8 5.5" />
    </Glyph>
  )
}

function WorkspaceIcon() {
  return (
    <Glyph>
      <path d="M5 21V5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v16M15 10h3a1 1 0 0 1 1 1v10M3 21h18M9 8h2M9 12h2M9 16h2" />
    </Glyph>
  )
}

function CheckIcon() {
  return (
    <Glyph>
      <path d="m5 12.5 4.5 4.5L19 7.5" />
    </Glyph>
  )
}

function PlusIcon() {
  return (
    <Glyph>
      <path d="M12 5v14M5 12h14" />
    </Glyph>
  )
}

function SignOutIcon() {
  return (
    <Glyph>
      <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10" />
    </Glyph>
  )
}

/** `requires`: workspace permission needed to show the link (settings are owner/admin). */
const ACCOUNT_LINKS: {
  href: string
  label: string
  icon: React.ReactNode
  requires?: PermissionAction
}[] = [
  {
    href: "/app/settings",
    label: "Workspace settings",
    requires: "admin",
    icon: (
      <Glyph>
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z" />
      </Glyph>
    ),
  },
  {
    href: "/app/settings/notifications",
    label: "Notification preferences",
    icon: (
      <Glyph>
        <path d="M4 7h10M4 17h6M18 7h2M14 17h6" />
        <circle cx="16" cy="7" r="2" />
        <circle cx="12" cy="17" r="2" />
      </Glyph>
    ),
  },
  {
    href: "/app/notifications",
    label: "All notifications",
    icon: (
      <Glyph>
        <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.9 1.9 0 0 0 3.4 0" />
      </Glyph>
    ),
  },
]

function SystemAdminIcon() {
  return (
    <Glyph>
      <path d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6l-8-3Z" />
      <path d="m9 12 2 2 4-4" />
    </Glyph>
  )
}
