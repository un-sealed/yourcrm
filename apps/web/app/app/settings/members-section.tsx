"use client"

import { useCallback, useEffect, useState } from "react"
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  Select,
  Skeleton,
  TextField,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch, apiFetchRaw } from "@/lib/api-client"
import { CopyButton } from "@/components/copy-button"
import { Card, CardHeader, Monogram } from "@/components/page"
import { CodeBlock, InsetHead, InsetRow, InsetTable, Notice, Td, Th, Tr } from "./admin-kit"
import {
  assignableRoles,
  formatSettingsTimestamp,
  inviteState,
  inviteStateTone,
  memberStatusLabel,
  roleTone,
  type IssuedInvite,
  type Paginated,
  type WorkspaceInvite,
  type WorkspaceMember,
} from "./types"

/**
 * Members and invitations (spec 41, P0).
 *
 * The role dropdown and the hidden actions are ergonomics only. Every rule
 * that matters — you cannot promote yourself, you cannot re-rank an owner
 * unless you are one, you cannot remove the last owner — is enforced by the
 * API, and this component shows the server's refusal verbatim instead of
 * guessing why it failed.
 *
 * Invitations are mailed, and then nobody here gets to see the link. Only
 * when mail is not set up or fails does the API hand it out, EXACTLY ONCE:
 * the server stores only a hash, so nobody (including this page, on reload)
 * can ever display it again. That is why it gets a copy affordance rather
 * than a quiet toast.
 */

type Props = {
  /** The signed-in user's role, used to trim the role menu. */
  actorRole: string
  /** The signed-in user's id, so the UI can mark "you" and hide self-actions. */
  actorUserId: string
}

type Pending = { member: WorkspaceMember; next: boolean } | null

export function MembersSection({ actorRole, actorUserId }: Props) {
  const [members, setMembers] = useState<WorkspaceMember[]>([])
  const [invites, setInvites] = useState<WorkspaceInvite[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [pending, setPending] = useState<Pending>(null)
  const [inviteEmail, setInviteEmail] = useState("")
  const [inviteRole, setInviteRole] = useState("member")
  const [issued, setIssued] = useState<IssuedInvite | null>(null)
  const [search, setSearch] = useState("")

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({ limit: "100" })
      if (search.trim() !== "") params.set("query", search.trim())
      const [memberPage, invitePage] = await Promise.all([
        apiFetchRaw<Paginated<WorkspaceMember>>(`/api/v1/settings/members?${params.toString()}`),
        apiFetchRaw<Paginated<WorkspaceInvite>>("/api/v1/settings/invites?limit=100"),
      ])
      setMembers(memberPage.data)
      setInvites(invitePage.data)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load workspace members.")
    } finally {
      setLoading(false)
    }
  }, [search])

  useEffect(() => {
    void load()
  }, [load])

  const changeRole = async (member: WorkspaceMember, role: string) => {
    setBusyId(member.membershipId)
    setActionError(null)
    try {
      await apiFetch(`/api/v1/settings/members/${member.membershipId}/role`, {
        method: "PATCH",
        body: { role },
      })
      await load()
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "That role change was rejected.")
    } finally {
      setBusyId(null)
    }
  }

  const setActive = async (member: WorkspaceMember, next: boolean) => {
    setBusyId(member.membershipId)
    setActionError(null)
    try {
      await apiFetch(
        `/api/v1/settings/members/${member.membershipId}/${next ? "reactivate" : "deactivate"}`,
        { method: "POST" },
      )
      await load()
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "That change was rejected.")
    } finally {
      setBusyId(null)
      setPending(null)
    }
  }

  const sendInvite = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setActionError(null)
    setBusyId("invite")
    try {
      setIssued(
        await apiFetch<IssuedInvite>("/api/v1/settings/invites", {
          method: "POST",
          body: { email: inviteEmail, role: inviteRole },
        }),
      )
      setInviteEmail("")
      await load()
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "The invitation could not be sent.")
    } finally {
      setBusyId(null)
    }
  }

  const resend = async (invite: WorkspaceInvite) => {
    setBusyId(invite.id)
    setActionError(null)
    try {
      setIssued(
        await apiFetch<IssuedInvite>(`/api/v1/settings/invites/${invite.id}/resend`, {
          method: "POST",
        }),
      )
      await load()
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "The invitation could not be resent.")
    } finally {
      setBusyId(null)
    }
  }

  const revoke = async (invite: WorkspaceInvite) => {
    setBusyId(invite.id)
    setActionError(null)
    try {
      await apiFetch(`/api/v1/settings/invites/${invite.id}`, { method: "DELETE" })
      // Its link does not work any more, so it must not be passed on.
      setIssued((shown) => (shown?.id === invite.id ? null : shown))
      await load()
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "The invitation could not be revoked.")
    } finally {
      setBusyId(null)
    }
  }

  const roleOptions = assignableRoles(actorRole).map((role) => ({ value: role, label: role }))

  return (
    <div className="flex flex-col gap-4">
      <Card aria-labelledby="members-heading">
        <CardHeader
          id="members-heading"
          title="Members"
          subtitle="Everyone with access to this workspace, and their role."
          action={
            <TextField
              aria-label="Search members"
              placeholder="Search by name or email"
              value={search}
              className="w-full rounded-pill bg-surface-2 sm:w-64"
              onChange={(e) => setSearch(e.currentTarget.value)}
            />
          }
        />

        {actionError !== null ? (
          <Notice tone="error" className="mb-4">
            {actionError}
          </Notice>
        ) : null}

        {loading ? (
          <div className="flex flex-col gap-2" aria-busy="true" aria-label="Loading members">
            <Skeleton className="h-11 w-full rounded-[14px]" />
            <Skeleton className="h-[52px] w-full rounded-ctl" />
            <Skeleton className="h-[52px] w-full rounded-ctl" />
            <Skeleton className="h-[52px] w-full rounded-ctl" />
          </div>
        ) : error !== null ? (
          <ErrorState message={error} onRetry={() => void load()} />
        ) : members.length === 0 ? (
          <EmptyState
            title="No members match"
            description="Invite a teammate below, or clear the search."
          />
        ) : (
          <InsetTable caption="Workspace members and their roles">
            <InsetHead>
              <Th>Member</Th>
              <Th>Role</Th>
              <Th>Status</Th>
              <Th>Last sign-in</Th>
              <Th align="right">Actions</Th>
            </InsetHead>
            <tbody>
              {members.map((member) => {
                const isSelf = member.userId === actorUserId
                return (
                  <Tr key={member.membershipId}>
                    <Td>
                      <div className="flex items-center gap-3">
                        <Monogram name={member.name ?? member.email} size="sm" />
                        <div className="min-w-0">
                          <div className="font-semibold text-ink-primary">
                            {member.name ?? member.email}
                            {isSelf ? (
                              <span className="ml-2 text-xs font-normal text-ink-muted">(you)</span>
                            ) : null}
                          </div>
                          <div className="text-xs text-ink-muted">{member.email}</div>
                        </div>
                      </div>
                    </Td>
                    <Td>
                      {isSelf ? (
                        <Badge tone={roleTone(member.role)}>{member.role}</Badge>
                      ) : (
                        <Select
                          aria-label={`Role for ${member.email}`}
                          value={member.role}
                          className="w-32"
                          disabled={busyId === member.membershipId || roleOptions.length === 0}
                          options={
                            roleOptions.some((option) => option.value === member.role)
                              ? roleOptions
                              : [{ value: member.role, label: member.role }, ...roleOptions]
                          }
                          onChange={(e) => void changeRole(member, e.currentTarget.value)}
                        />
                      )}
                    </Td>
                    <Td>
                      <Badge tone={member.active ? "success" : "secondary"}>
                        {memberStatusLabel(member)}
                      </Badge>
                    </Td>
                    <Td className="tabular-nums text-ink-secondary">
                      {formatSettingsTimestamp(member.lastLoginAt)}
                    </Td>
                    <Td align="right">
                      {isSelf ? (
                        <span className="text-xs text-ink-muted">—</span>
                      ) : (
                        <Button
                          size="sm"
                          variant={member.active ? "outline" : "secondary"}
                          disabled={busyId === member.membershipId}
                          onClick={() => setPending({ member, next: !member.active })}
                        >
                          {member.active ? "Deactivate" : "Reactivate"}
                        </Button>
                      )}
                    </Td>
                  </Tr>
                )
              })}
            </tbody>
          </InsetTable>
        )}
      </Card>

      <Card aria-labelledby="invites-heading">
        <CardHeader
          id="invites-heading"
          title="Invitations"
          subtitle="Invite a teammate by email. An invitation is for one address and works once."
        />

        <form
          className="flex flex-col gap-3 rounded-[16px] bg-surface-2 p-4 sm:flex-row sm:flex-wrap sm:items-end"
          onSubmit={sendInvite}
        >
          <Field label="Email" htmlFor="invite-email" className="min-w-0 flex-1 sm:min-w-64">
            <TextField
              id="invite-email"
              type="email"
              required
              value={inviteEmail}
              placeholder="teammate@example.com"
              onChange={(e) => setInviteEmail(e.currentTarget.value)}
            />
          </Field>
          <Field label="Role" htmlFor="invite-role">
            <Select
              id="invite-role"
              value={inviteRole}
              className="sm:w-36"
              options={roleOptions}
              onChange={(e) => setInviteRole(e.currentTarget.value)}
            />
          </Field>
          <Button type="submit" disabled={busyId === "invite" || inviteEmail.trim() === ""}>
            {busyId === "invite" ? "Inviting…" : "Send invite"}
          </Button>
        </form>

        {issued !== null ? (
          <InviteResult invite={issued} onDismiss={() => setIssued(null)} />
        ) : null}

        <div className="mt-4">
          {loading ? (
            <Skeleton className="h-[60px] w-full rounded-[16px]" />
          ) : invites.length === 0 ? (
            <EmptyState
              title="No pending invitations"
              description="Invited people appear here until they accept or the invite expires."
            />
          ) : (
            <ul className="flex flex-col gap-2">
              {invites.map((invite) => {
                const state = inviteState(invite)
                return (
                  <InsetRow key={invite.id}>
                    <div className="flex min-w-0 items-center gap-3">
                      <Monogram name={invite.email} size="sm" />
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-ink-primary">
                          {invite.email}
                        </div>
                        <div className="text-xs text-ink-muted">
                          {invite.role} ·{" "}
                          {invite.emailedAt !== null
                            ? `emailed ${formatSettingsTimestamp(invite.emailedAt)}`
                            : "link not emailed"}{" "}
                          · expires {formatSettingsTimestamp(invite.expiresAt)}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge tone={inviteStateTone(state)}>{state}</Badge>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyId === invite.id}
                        onClick={() => void resend(invite)}
                      >
                        Resend
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busyId === invite.id}
                        onClick={() => void revoke(invite)}
                      >
                        Revoke
                      </Button>
                    </div>
                  </InsetRow>
                )
              })}
            </ul>
          )}
        </div>
      </Card>

      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        title={pending?.next === true ? "Reactivate this member?" : "Deactivate this member?"}
        description={
          pending?.next === true
            ? `${pending.member.email} can open this workspace again. API keys they made before stay switched off.`
            : `${pending?.member.email ?? "This member"} loses access at once. Their records, teams and history are kept. API keys they made and invitations they sent stop working, and do not come back if you reactivate them.`
        }
        confirmLabel={pending?.next === true ? "Reactivate" : "Deactivate"}
        danger={pending?.next !== true}
        loading={busyId !== null}
        onConfirm={() => pending !== null && void setActive(pending.member, pending.next)}
      />
    </div>
  )
}

/** What became of the invitation that was just sent. */
function InviteResult({ invite, onDismiss }: { invite: IssuedInvite; onDismiss: () => void }) {
  if (invite.token === undefined) {
    return (
      <Notice tone="success" className="mt-4">
        We emailed an invitation to {invite.email}.
      </Notice>
    )
  }
  // Behind the "#", which browsers never send, so it ends up in no log.
  const link = `${window.location.origin}/invite#${invite.token}`
  return (
    <div
      role="status"
      className="mt-4 flex flex-col gap-2 rounded-[16px] bg-volt-soft p-4 ring-1 ring-inset ring-border"
    >
      <p className="text-sm font-semibold text-ink-primary">
        {invite.emailFailed
          ? `We couldn't email ${invite.email}. Send them this link yourself.`
          : `Email is not set up here. Send this link to ${invite.email} yourself.`}
      </p>
      <p className="text-xs text-ink-secondary">
        We can&rsquo;t show it again. If you lose it, resend the invitation to get a new one.
      </p>
      <CodeBlock className="whitespace-pre-wrap break-all bg-surface-1 p-3">{link}</CodeBlock>
      <div className="flex gap-2">
        <CopyButton text={link} label="Copy link" />
        <Button size="sm" variant="ghost" onClick={onDismiss}>
          Dismiss
        </Button>
      </div>
    </div>
  )
}
