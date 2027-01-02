"use client"

import { useEffect, useState } from "react"
import { ErrorState, Skeleton, Tabs } from "@unsealed-crm/ui"
import { ApiError, apiFetch } from "@/lib/api-client"
import { RequireWorkspaceAccess } from "@/components/access-gate"
import { Card, PageHeader } from "@/components/page"
import { AuditSection } from "./audit-section"
import { MembersSection } from "./members-section"
import { PrivacySection } from "./privacy-section"
import { TeamsSection } from "./teams-section"
import { SETTINGS_SECTIONS, type SettingsSection } from "./types"
import { WorkspaceSection } from "./workspace-section"

/**
 * Settings, security & compliance (specs 40 + 41, P0).
 *
 * Five sections behind one shell: workspace profile, members + invitations,
 * teams, the append-only audit log, and GDPR/DPDP data requests.
 *
 * The page loads the caller's own membership first, and every section that
 * offers a privileged action trims itself to that role — but nothing here is
 * a security boundary. The API re-checks the role on every request and
 * re-runs the escalation guards (no self-promotion, no touching an owner
 * unless you are one, never remove the last owner), so a hand-crafted
 * request gets the same 403 this UI would have prevented.
 *
 * What belongs to the person and not to the workspace (password, two-step
 * sign-in, sessions) is on `./account`, which is open to every role.
 *
 * NOT IN P0 (spec 40 §3, reported rather than stubbed): SAML/OIDC SSO, SCIM
 * provisioning, passkeys, IP allowlists and encryption-key rotation. Each
 * needs its own table and a hook in the login path; a disabled toggle for
 * them here would suggest a control that does not exist.
 */

type Me = {
  user: { id: string; email: string; name?: string | null }
  workspaceId: string | null
  memberships: { workspaceId: string; role: string }[]
}

/**
 * Workspace settings are owner/admin only (spec 40/41 §8): every endpoint
 * behind these tabs requires `admin`, so a member or viewer gets a clear
 * "no access" state instead of five tabs of 403s. Personal preferences live
 * elsewhere (/app/settings/notifications) and stay open to everyone.
 */
export default function SettingsPage() {
  return (
    <RequireWorkspaceAccess action="admin" title="Settings">
      <WorkspaceSettings />
    </RequireWorkspaceAccess>
  )
}

function WorkspaceSettings() {
  const [section, setSection] = useState<SettingsSection>("workspace")
  const [me, setMe] = useState<Me | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    setLoading(true)
    apiFetch<Me>("/api/v1/auth/me")
      .then((data) => {
        if (active) setMe(data)
      })
      .catch((err: unknown) => {
        if (active) {
          setError(err instanceof ApiError ? err.message : "Could not load your session.")
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  if (loading) {
    return (
      <div
        className="mx-auto flex max-w-[1440px] flex-col gap-4"
        aria-busy="true"
        aria-label="Loading settings"
      >
        <div className="flex flex-col gap-2 pb-5 pt-1">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-10 w-48" />
          <Skeleton className="h-4 w-80" />
        </div>
        <Skeleton className="h-12 w-full max-w-xl rounded-pill" />
        <Skeleton className="h-[420px] w-full rounded-card" />
      </div>
    )
  }

  if (error !== null || me === null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        <PageHeader eyebrow="Workspace" title="Settings" />
        <Card>
          <ErrorState
            message={error ?? "Could not load your session."}
            onRetry={() => window.location.reload()}
          />
        </Card>
      </div>
    )
  }

  const actorRole =
    me.memberships.find((membership) => membership.workspaceId === me.workspaceId)?.role ?? "viewer"

  const content: Record<SettingsSection, React.ReactNode> = {
    workspace: <WorkspaceSection />,
    members: <MembersSection actorRole={actorRole} actorUserId={me.user.id} />,
    teams: <TeamsSection />,
    audit: <AuditSection />,
    privacy: <PrivacySection />,
  }

  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader
        eyebrow="Workspace"
        title="Settings"
        description="Your workspace profile, the people in it, and the record of what changed."
        actions={
          <span className="inline-flex h-11 items-center gap-2.5 rounded-pill bg-surface-1 py-1 pl-1 pr-4 text-[13px] text-ink-secondary shadow-card">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-volt text-[12px] font-semibold uppercase text-volt-ink">
              {(me.user.name ?? me.user.email).slice(0, 1)}
            </span>
            <span>
              Signed in as{" "}
              <span className="font-semibold text-ink-primary">
                {me.user.name ?? me.user.email}
              </span>{" "}
              · role <span className="font-semibold capitalize text-ink-primary">{actorRole}</span>
            </span>
          </span>
        }
      />

      <Tabs
        ariaLabel="Settings sections"
        value={section}
        onValueChange={(value) => setSection(value as SettingsSection)}
        items={SETTINGS_SECTIONS.map((item) => ({
          value: item.value,
          label: item.label,
          content: content[item.value],
        }))}
      />
    </div>
  )
}
