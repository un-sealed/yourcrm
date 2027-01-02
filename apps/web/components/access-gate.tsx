"use client"

import { EmptyState, ErrorState, Skeleton } from "@unsealed-crm/ui"
import { useWorkspaceAccess } from "@/lib/use-me"
import type { PermissionAction } from "@/lib/workspace-access"
import { Card, PageHeader } from "./page"

/**
 * Page-level gate for workspace configuration screens (settings, members,
 * integrations, API keys, import/export, …). Renders a clear "you need an
 * admin" state instead of a page full of controls the API would 403.
 *
 * Ergonomics only — the API enforces the same rule in every service method.
 */
export function RequireWorkspaceAccess({
  action,
  title,
  eyebrow = "Workspace",
  children,
}: {
  action: PermissionAction
  /** Page title shown above the "no access" state. */
  title: string
  eyebrow?: string
  children: React.ReactNode
}) {
  const access = useWorkspaceAccess()
  if (access.failed) {
    return (
      <div className="mx-auto max-w-[1440px]">
        <PageHeader eyebrow={eyebrow} title={title} />
        <Card>
          <ErrorState message="We couldn't check your access." onRetry={access.retry} />
        </Card>
      </div>
    )
  }
  if (!access.ready) {
    return (
      <div className="mx-auto flex max-w-[1440px] flex-col gap-4" aria-busy="true">
        <Skeleton className="h-10 w-48" />
        <Skeleton className="h-[320px] w-full rounded-card" />
      </div>
    )
  }
  if (access.can(action)) return <>{children}</>
  return <NoAccess title={title} eyebrow={eyebrow} reason={access.reason(action)} />
}

export function NoAccess({
  title,
  eyebrow = "Workspace",
  reason,
}: {
  title: string
  eyebrow?: string
  reason: string | null
}) {
  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader eyebrow={eyebrow} title={title} />
      <Card>
        <EmptyState
          title="You don't have access to this page"
          description={
            reason ?? "Your workspace role doesn't include this. Ask a workspace admin or owner."
          }
        />
      </Card>
    </div>
  )
}
