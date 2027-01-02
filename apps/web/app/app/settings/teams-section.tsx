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
  cn,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch, apiFetchRaw } from "@/lib/api-client"
import { Card, CardHeader, Monogram } from "@/components/page"
import { InsetRow, Notice } from "./admin-kit"
import type { Paginated, WorkspaceMember, WorkspaceTeam, WorkspaceTeamMember } from "./types"

/**
 * Teams (spec 41, P0).
 *
 * A team groups members for ownership and visibility — it grants no
 * permissions, which is why this panel never offers a workspace role. The
 * "lead" position is a label inside the team, and the badge says so.
 */

type TeamDetail = WorkspaceTeam & { members: WorkspaceTeamMember[] }

export function TeamsSection() {
  const [teams, setTeams] = useState<WorkspaceTeam[]>([])
  const [members, setMembers] = useState<WorkspaceMember[]>([])
  const [selected, setSelected] = useState<TeamDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState("")
  const [addMembershipId, setAddMembershipId] = useState("")
  const [confirmDelete, setConfirmDelete] = useState<WorkspaceTeam | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [teamPage, memberPage] = await Promise.all([
        apiFetchRaw<Paginated<WorkspaceTeam>>("/api/v1/settings/teams?limit=100"),
        apiFetchRaw<Paginated<WorkspaceMember>>("/api/v1/settings/members?limit=100"),
      ])
      setTeams(teamPage.data)
      setMembers(memberPage.data)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load teams.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const open = async (team: WorkspaceTeam) => {
    setActionError(null)
    try {
      setSelected(await apiFetch<TeamDetail>(`/api/v1/settings/teams/${team.id}`))
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Could not open that team.")
    }
  }

  const create = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setBusy(true)
    setActionError(null)
    try {
      const team = await apiFetch<WorkspaceTeam>("/api/v1/settings/teams", {
        method: "POST",
        body: { name },
      })
      setName("")
      await load()
      await open(team)
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "The team could not be created.")
    } finally {
      setBusy(false)
    }
  }

  const remove = async (team: WorkspaceTeam) => {
    setBusy(true)
    setActionError(null)
    try {
      await apiFetch(`/api/v1/settings/teams/${team.id}`, { method: "DELETE" })
      if (selected?.id === team.id) setSelected(null)
      await load()
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "The team could not be deleted.")
    } finally {
      setBusy(false)
      setConfirmDelete(null)
    }
  }

  const addMember = async () => {
    if (selected === null || addMembershipId === "") return
    setBusy(true)
    setActionError(null)
    try {
      await apiFetch(`/api/v1/settings/teams/${selected.id}/members`, {
        method: "POST",
        body: { membershipId: addMembershipId, teamRole: "member" },
      })
      setAddMembershipId("")
      await open(selected)
      await load()
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "That member could not be added.")
    } finally {
      setBusy(false)
    }
  }

  const removeMember = async (membershipId: string) => {
    if (selected === null) return
    setBusy(true)
    setActionError(null)
    try {
      await apiFetch(`/api/v1/settings/teams/${selected.id}/members/${membershipId}`, {
        method: "DELETE",
      })
      await open(selected)
      await load()
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "That member could not be removed.")
    } finally {
      setBusy(false)
    }
  }

  const candidates = members.filter(
    (member) =>
      member.active &&
      !(selected?.members ?? []).some((edge) => edge.membershipId === member.membershipId),
  )

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <Card aria-labelledby="teams-heading">
        <CardHeader
          id="teams-heading"
          title="Teams"
          subtitle="Teams group people for ownership and visibility. They carry no permissions — a member's access always comes from their workspace role."
        />

        <form
          className="flex flex-col gap-3 rounded-[16px] bg-surface-2 p-4 sm:flex-row sm:items-end"
          onSubmit={create}
        >
          <Field label="New team" htmlFor="team-name" className="min-w-0 flex-1">
            <TextField
              id="team-name"
              required
              value={name}
              placeholder="Field Sales EMEA"
              onChange={(e) => setName(e.currentTarget.value)}
            />
          </Field>
          <Button type="submit" disabled={busy || name.trim() === ""}>
            Create team
          </Button>
        </form>

        {actionError !== null ? (
          <Notice tone="error" className="mt-4">
            {actionError}
          </Notice>
        ) : null}

        <div className="mt-4">
          {loading ? (
            <div className="flex flex-col gap-2" aria-busy="true" aria-label="Loading teams">
              <Skeleton className="h-[68px] w-full rounded-[16px]" />
              <Skeleton className="h-[68px] w-full rounded-[16px]" />
            </div>
          ) : error !== null ? (
            <ErrorState message={error} onRetry={() => void load()} />
          ) : teams.length === 0 ? (
            <EmptyState
              title="No teams yet"
              description="Create your first team to group owners of records and inboxes."
            />
          ) : (
            <ul className="flex flex-col gap-2">
              {teams.map((team) => {
                const current = selected?.id === team.id
                return (
                  <InsetRow
                    key={team.id}
                    className={cn(current && "bg-surface-1 ring-2 ring-inset ring-brand")}
                  >
                    <button
                      type="button"
                      className="group flex min-w-0 items-center gap-3 rounded-ctl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
                      onClick={() => void open(team)}
                      aria-current={current ? "true" : undefined}
                    >
                      <Monogram name={team.name} size="sm" />
                      <span className="min-w-0">
                        <span className="font-semibold text-ink-primary group-hover:underline">
                          {team.name}
                        </span>
                        <span className="ml-2 text-xs text-ink-muted">/{team.slug}</span>
                        <span className="block text-xs text-ink-muted">
                          {team.memberCount} member{team.memberCount === 1 ? "" : "s"}
                        </span>
                      </span>
                    </button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => setConfirmDelete(team)}
                    >
                      Delete
                    </Button>
                  </InsetRow>
                )
              })}
            </ul>
          )}
        </div>
      </Card>

      <Card aria-labelledby="team-detail-heading">
        <CardHeader
          id="team-detail-heading"
          title={selected?.name ?? "Team members"}
          subtitle={
            selected === null
              ? "Pick a team on the left to see who is in it."
              : `${selected.members.length} member${selected.members.length === 1 ? "" : "s"}`
          }
        />
        {selected === null ? (
          <EmptyState title="Select a team" description="Pick a team to manage its members." />
        ) : (
          <>
            <div className="flex flex-col gap-3 rounded-[16px] bg-surface-2 p-4 sm:flex-row sm:items-end">
              <Field label="Add member" htmlFor="team-add-member" className="min-w-0 flex-1">
                <Select
                  id="team-add-member"
                  value={addMembershipId}
                  placeholder="Choose a member"
                  options={candidates.map((member) => ({
                    value: member.membershipId,
                    label: member.name ?? member.email,
                  }))}
                  onChange={(e) => setAddMembershipId(e.currentTarget.value)}
                />
              </Field>
              <Button disabled={busy || addMembershipId === ""} onClick={() => void addMember()}>
                Add
              </Button>
            </div>

            <div className="mt-4">
              {selected.members.length === 0 ? (
                <EmptyState
                  title="Nobody in this team yet"
                  description="Add a workspace member above."
                />
              ) : (
                <ul className="flex flex-col gap-2">
                  {selected.members.map((edge) => {
                    const label = edge.name ?? edge.email ?? edge.membershipId
                    return (
                      <InsetRow key={edge.id}>
                        <div className="flex min-w-0 items-center gap-3">
                          <Monogram name={label} size="sm" />
                          <div className="min-w-0">
                            <div className="truncate font-semibold text-ink-primary">{label}</div>
                            <div className="text-xs text-ink-muted">
                              workspace role: {edge.workspaceRole ?? "unknown"}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge tone="outline">team {edge.teamRole}</Badge>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            onClick={() => void removeMember(edge.membershipId)}
                          >
                            Remove
                          </Button>
                        </div>
                      </InsetRow>
                    )
                  })}
                </ul>
              )}
            </div>
          </>
        )}
      </Card>

      <ConfirmDialog
        open={confirmDelete !== null}
        onOpenChange={(open) => !open && setConfirmDelete(null)}
        title="Delete this team?"
        description={`${confirmDelete?.name ?? "The team"} is soft-deleted: its membership history stays in the audit log.`}
        confirmLabel="Delete team"
        danger
        loading={busy}
        onConfirm={() => confirmDelete !== null && void remove(confirmDelete)}
      />
    </div>
  )
}
