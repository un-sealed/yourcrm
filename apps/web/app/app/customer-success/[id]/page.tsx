"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import {
  Badge,
  Button,
  Checkbox,
  ConfirmDialog,
  DatePicker,
  EmptyState,
  ErrorState,
  Field,
  RecordHeader,
  Select,
  Skeleton,
  Tabs,
  TextField,
  toast,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch } from "@/lib/api-client"
import {
  BackLink,
  Card,
  CardHeader,
  DetailGrid,
  PAGE_ICONS,
  PropertyList,
  QuickAction,
  RecordHero,
} from "@/components/page"
import { HealthChip, HealthHero, HealthHistoryBars } from "../_components/health"
import {
  CS_LIFECYCLE_OPTIONS,
  formatCurrency,
  formatDate,
  formatScore,
  lifecycleTone,
  type CsAccount,
  type CsHealthScore,
  type CsPlaybookCatalogEntry,
  type CsPlaybookTaskList,
  type CsRenewal,
  type CsRenewalListResponse,
} from "../types"
import { useWorkspaceAccess } from "@/lib/use-me"

const REFRESH_ICON = (
  <path d="M20 11a8 8 0 0 0-14.9-3.5M4 4v4h4M4 13a8 8 0 0 0 14.9 3.5M20 20v-4h-4" />
)

function renewalTone(status: string): "success" | "destructive" | "secondary" {
  if (status === "won") return "success"
  if (status === "lost") return "destructive"
  return "secondary"
}

const RENEWAL_STATUS_OPTIONS = [
  { value: "open", label: "Open" },
  { value: "won", label: "Won" },
  { value: "lost", label: "Lost" },
]

/**
 * CS account record page (docs/design/DASHBOARD-REDESIGN.md §4 detail): hero
 * with the health chip, tabbed main card, and a side column led by the
 * night health-score card.
 */
export default function CustomerSuccessAccountDetailPage() {
  const access = useWorkspaceAccess()
  const canUpdate = access.can("update")
  const canCreate = access.can("create")
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const id = params.id

  const [account, setAccount] = useState<CsAccount | null>(null)
  const [healthHistory, setHealthHistory] = useState<CsHealthScore[]>([])
  const [renewals, setRenewals] = useState<CsRenewal[]>([])
  const [playbooks, setPlaybooks] = useState<CsPlaybookCatalogEntry[]>([])
  const [playbookTasks, setPlaybookTasks] = useState<CsPlaybookTaskList>({ links: [], tasks: [] })
  const [tab, setTab] = useState("overview")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [lifecycleStage, setLifecycleStage] = useState("onboarding")
  const [arr, setArr] = useState("")
  const [renewalDate, setRenewalDate] = useState("")
  const [notes, setNotes] = useState("")
  const [saving, setSaving] = useState(false)
  const [recomputing, setRecomputing] = useState(false)

  const [selectedPlaybook, setSelectedPlaybook] = useState("")
  const [applyingPlaybook, setApplyingPlaybook] = useState(false)

  const [newRenewalDate, setNewRenewalDate] = useState("")
  const [newRenewalRisk, setNewRenewalRisk] = useState(false)
  const [creatingRenewal, setCreatingRenewal] = useState(false)

  const [confirmDelete, setConfirmDelete] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [accountData, history, renewalList, catalogue, tasks] = await Promise.all([
        apiFetch<CsAccount>(`/api/v1/customer-success/accounts/${id}`),
        apiFetch<CsHealthScore[]>(`/api/v1/customer-success/accounts/${id}/health-scores`),
        apiFetch<CsRenewalListResponse>(`/api/v1/customer-success/renewals?accountId=${id}`),
        apiFetch<CsPlaybookCatalogEntry[]>("/api/v1/customer-success/playbooks"),
        apiFetch<CsPlaybookTaskList>(`/api/v1/customer-success/accounts/${id}/playbook-tasks`),
      ])
      setAccount(accountData)
      setLifecycleStage(accountData.lifecycleStage)
      setArr(accountData.arr ?? "")
      setRenewalDate(accountData.renewalDate ?? "")
      setNotes(accountData.notes ?? "")
      setHealthHistory(history)
      setRenewals(renewalList.data)
      setPlaybooks(catalogue)
      setPlaybookTasks(tasks)
      if (catalogue[0]) setSelectedPlaybook((prev) => prev || (catalogue[0]?.key ?? ""))
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load this account.")
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      const updated = await apiFetch<CsAccount>(`/api/v1/customer-success/accounts/${id}`, {
        method: "PATCH",
        body: {
          lifecycleStage,
          ...(arr.trim() === "" ? { arr: null } : { arr: Number(arr) }),
          ...(renewalDate.trim() === "" ? { renewalDate: null } : { renewalDate }),
          notes: notes.trim() === "" ? null : notes.trim(),
        },
      })
      setAccount(updated)
      toast({ title: "Account updated" })
    } catch (err) {
      toast({
        title: "Update failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setSaving(false)
    }
  }

  const recompute = async () => {
    setRecomputing(true)
    try {
      await apiFetch<CsHealthScore>(`/api/v1/customer-success/accounts/${id}/health-scores`, {
        method: "POST",
      })
      toast({ title: "Health score recomputed" })
      await load()
    } catch (err) {
      toast({
        title: "Recompute failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setRecomputing(false)
    }
  }

  const applyPlaybook = async () => {
    if (selectedPlaybook === "") return
    setApplyingPlaybook(true)
    try {
      await apiFetch(`/api/v1/customer-success/accounts/${id}/playbooks/apply`, {
        method: "POST",
        body: { playbookKey: selectedPlaybook },
      })
      toast({ title: "Playbook applied", description: "Tasks were created for this account." })
      await load()
    } catch (err) {
      toast({
        title: "Could not apply playbook",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setApplyingPlaybook(false)
    }
  }

  const createRenewal = async (e: React.FormEvent) => {
    e.preventDefault()
    if (newRenewalDate.trim() === "") return
    setCreatingRenewal(true)
    try {
      await apiFetch("/api/v1/customer-success/renewals", {
        method: "POST",
        body: { accountId: id, renewalDate: newRenewalDate, riskFlag: newRenewalRisk },
      })
      toast({ title: "Renewal added" })
      setNewRenewalDate("")
      setNewRenewalRisk(false)
      await load()
    } catch (err) {
      toast({
        title: "Could not add renewal",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setCreatingRenewal(false)
    }
  }

  const remove = async () => {
    try {
      await apiFetch(`/api/v1/customer-success/accounts/${id}`, { method: "DELETE" })
      toast({ title: "Account deleted", description: "It can be restored from trash." })
      router.push("/app/customer-success")
    } catch (err) {
      toast({
        title: "Delete failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    }
  }

  if (loading) {
    return (
      <div
        className="mx-auto flex max-w-[1440px] flex-col gap-4"
        aria-busy="true"
        aria-label="Loading account"
      >
        <Skeleton className="h-8 w-28 rounded-pill" />
        <Skeleton className="h-[220px] w-full rounded-card" />
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <Skeleton className="h-[360px] rounded-card" />
          <Skeleton className="h-[360px] rounded-card" />
        </div>
      </div>
    )
  }

  if (error !== null || account === null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        <BackLink href="/app/customer-success" label="Customer success" className="mb-4" />
        <Card>
          <ErrorState
            message={error ?? "This account does not exist."}
            onRetry={() => void load()}
          />
        </Card>
      </div>
    )
  }

  const latest = healthHistory[0] ?? null

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/customer-success" label="Customer success" className="mb-4" />

      <RecordHero
        name={account.companyId}
        actions={
          <>
            {canUpdate ? (
              <QuickAction
                label={recomputing ? "Scoring…" : "Recompute"}
                icon={REFRESH_ICON}
                onClick={() => {
                  if (!recomputing) void recompute()
                }}
              />
            ) : null}
            <span className="ml-auto" />
            {access.can("delete") ? (
              <QuickAction
                label="Delete"
                icon={PAGE_ICONS.trash}
                tone="danger"
                onClick={() => setConfirmDelete(true)}
              />
            ) : null}
          </>
        }
      >
        <RecordHeader
          title={account.companyId}
          subtitle={`ARR ${formatCurrency(account.arr)} · Renewal ${formatDate(account.renewalDate)}`}
          status={{
            label: account.lifecycleStage.replace("_", " "),
            tone: lifecycleTone(account.lifecycleStage),
          }}
          owner={account.ownerId ? { name: account.ownerId } : undefined}
          actions={
            latest ? (
              <HealthChip score={latest.score} size="lg" />
            ) : (
              <Badge tone="secondary">No health score yet</Badge>
            )
          }
        />
      </RecordHero>

      <DetailGrid
        main={
          <Card>
            <Tabs
              value={tab}
              onValueChange={setTab}
              ariaLabel="Account sections"
              items={[
                {
                  value: "overview",
                  label: "Overview",
                  content: (
                    <form
                      onSubmit={save}
                      aria-label="Edit account"
                      className="flex flex-col gap-4 pt-1"
                    >
                      <div className="grid gap-4 sm:grid-cols-2">
                        <Field label="Lifecycle stage" htmlFor="edit-lifecycle">
                          <Select
                            id="edit-lifecycle"
                            value={lifecycleStage}
                            onChange={(e) => setLifecycleStage(e.currentTarget.value)}
                            options={CS_LIFECYCLE_OPTIONS}
                          />
                        </Field>
                        <Field label="ARR" htmlFor="edit-arr">
                          <TextField
                            id="edit-arr"
                            type="number"
                            min="0"
                            step="0.01"
                            value={arr}
                            onChange={(e) => setArr(e.currentTarget.value)}
                          />
                        </Field>
                      </div>
                      <Field label="Renewal date" htmlFor="edit-renewal-date">
                        <DatePicker
                          id="edit-renewal-date"
                          value={renewalDate}
                          onChange={(e) => setRenewalDate(e.currentTarget.value)}
                        />
                      </Field>
                      <Field label="Notes" htmlFor="edit-notes">
                        <TextField
                          id="edit-notes"
                          value={notes}
                          onChange={(e) => setNotes(e.currentTarget.value)}
                        />
                      </Field>
                      <div>
                        <Button
                          type="submit"
                          disabled={saving || !canUpdate}
                          title={access.reason("update") ?? undefined}
                        >
                          {saving ? "Saving…" : "Save changes"}
                        </Button>
                      </div>
                    </form>
                  ),
                },
                {
                  value: "health",
                  label: "Health",
                  content: (
                    <div className="flex flex-col gap-6 pt-1">
                      {latest ? (
                        <section aria-label="Latest health factors" className="flex flex-col gap-3">
                          <h2 className="text-[15px] font-semibold text-ink-primary">
                            Latest score: {formatScore(latest.score)} (computed{" "}
                            {formatDate(latest.computedAt)})
                          </h2>
                          <div className="overflow-x-auto rounded-[16px] bg-surface-2 p-1">
                            <table className="w-full text-left text-sm">
                              <thead>
                                <tr className="text-[12px] text-ink-muted">
                                  <th className="px-3 py-2 font-semibold">Factor</th>
                                  <th className="px-3 py-2 text-right font-semibold">Raw value</th>
                                  <th className="px-3 py-2 font-semibold">Score</th>
                                  <th className="px-3 py-2 text-right font-semibold">Weight</th>
                                  <th className="px-3 py-2 text-right font-semibold">
                                    Contribution
                                  </th>
                                </tr>
                              </thead>
                              <tbody className="rounded-[12px] bg-surface-1">
                                {latest.factors.map((factor) => (
                                  <tr
                                    key={factor.key}
                                    className="border-b border-border last:border-0"
                                  >
                                    <td className="px-3 py-3 font-medium text-ink-primary">
                                      {factor.label}
                                    </td>
                                    <td className="px-3 py-3 text-right tabular-nums text-ink-secondary">
                                      {factor.rawValue ?? "—"}
                                    </td>
                                    <td className="px-3 py-3">
                                      <div className="flex items-center gap-2">
                                        <span
                                          aria-hidden="true"
                                          className="hatch flex h-2 w-20 overflow-hidden rounded-pill bg-surface-2"
                                        >
                                          <span
                                            className="h-full rounded-pill bg-brand"
                                            style={{
                                              width: `${Math.min(100, Math.max(0, factor.normalizedScore))}%`,
                                            }}
                                          />
                                        </span>
                                        <span className="tabular-nums text-ink-primary">
                                          {factor.normalizedScore.toFixed(1)}
                                        </span>
                                      </div>
                                    </td>
                                    <td className="px-3 py-3 text-right tabular-nums text-ink-secondary">
                                      {factor.weight}
                                    </td>
                                    <td className="px-3 py-3 text-right font-semibold tabular-nums text-ink-primary">
                                      {factor.contribution.toFixed(1)}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </section>
                      ) : (
                        <EmptyState
                          title="No health score yet"
                          description="Recompute to score this account from recent activity and open deals."
                          action={
                            canUpdate ? (
                              <Button onClick={() => void recompute()} disabled={recomputing}>
                                {recomputing ? "Recomputing…" : "Recompute health"}
                              </Button>
                            ) : undefined
                          }
                        />
                      )}
                      {healthHistory.length > 1 ? (
                        <section aria-label="Health history" className="flex flex-col gap-3">
                          <h3 className="text-[15px] font-semibold text-ink-primary">History</h3>
                          <HealthHistoryBars history={healthHistory} />
                          <ul className="flex flex-wrap gap-2 text-sm">
                            {healthHistory.map((entry) => (
                              <li
                                key={entry.id}
                                className="flex items-center gap-2 rounded-pill bg-surface-2 py-1 pl-1 pr-3"
                              >
                                <HealthChip score={entry.score} size="sm" />
                                <span className="tabular-nums text-ink-muted">
                                  {formatDate(entry.computedAt)}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </section>
                      ) : null}
                    </div>
                  ),
                },
                {
                  value: "renewals",
                  label: "Renewals",
                  content: (
                    <div className="flex flex-col gap-5 pt-1">
                      {renewals.length === 0 ? (
                        <EmptyState
                          title="No renewals tracked"
                          description="Add a renewal date to start tracking this account's next contract cycle."
                        />
                      ) : (
                        <ul className="flex flex-col gap-2 text-sm">
                          {renewals.map((renewal) => (
                            <li
                              key={renewal.id}
                              className="flex flex-wrap items-center gap-2 rounded-[16px] bg-surface-2 p-3"
                            >
                              <span className="font-semibold tabular-nums text-ink-primary">
                                {formatDate(renewal.renewalDate)}
                              </span>
                              <Badge tone={renewalTone(renewal.status)}>{renewal.status}</Badge>
                              {renewal.riskFlag ? <Badge tone="warning">At risk</Badge> : null}
                              <span className="ml-auto tabular-nums text-ink-secondary">
                                {formatCurrency(renewal.arr)}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                      {canCreate ? (
                        <form
                          onSubmit={createRenewal}
                          aria-label="Add renewal"
                          className="flex flex-wrap items-end gap-3 border-t border-border pt-5"
                        >
                          <Field label="Renewal date" htmlFor="new-renewal-date">
                            <DatePicker
                              id="new-renewal-date"
                              value={newRenewalDate}
                              onChange={(e) => setNewRenewalDate(e.currentTarget.value)}
                              required
                            />
                          </Field>
                          <Field label="Status" htmlFor="new-renewal-status">
                            <Select
                              id="new-renewal-status"
                              value="open"
                              onChange={() => undefined}
                              options={RENEWAL_STATUS_OPTIONS}
                            />
                          </Field>
                          <label className="flex h-10 items-center gap-2 text-sm text-ink-primary">
                            <Checkbox
                              checked={newRenewalRisk}
                              onChange={(e) => setNewRenewalRisk(e.currentTarget.checked)}
                            />
                            At risk
                          </label>
                          <Button
                            type="submit"
                            disabled={creatingRenewal || newRenewalDate.trim() === ""}
                          >
                            {creatingRenewal ? "Adding…" : "Add renewal"}
                          </Button>
                        </form>
                      ) : null}
                    </div>
                  ),
                },
                {
                  value: "playbooks",
                  label: "Playbooks",
                  content: (
                    <div className="flex flex-col gap-5 pt-1">
                      {canCreate ? (
                        <section
                          aria-label="Apply a playbook"
                          className="flex flex-wrap items-end gap-3 rounded-[16px] bg-surface-2 p-4"
                        >
                          <Field label="Playbook" htmlFor="playbook-select">
                            <Select
                              id="playbook-select"
                              value={selectedPlaybook}
                              onChange={(e) => setSelectedPlaybook(e.currentTarget.value)}
                              options={playbooks.map((p) => ({
                                value: p.key,
                                label: `${p.label} (${p.taskCount})`,
                              }))}
                            />
                          </Field>
                          <Button
                            onClick={() => void applyPlaybook()}
                            disabled={applyingPlaybook || selectedPlaybook === ""}
                          >
                            {applyingPlaybook ? "Applying…" : "Apply playbook"}
                          </Button>
                        </section>
                      ) : null}
                      {playbookTasks.links.length === 0 ? (
                        <EmptyState
                          title="No playbooks applied yet"
                          description="Applying a playbook creates real tasks for this account's company."
                        />
                      ) : (
                        <ul className="flex flex-col gap-2 text-sm">
                          {playbookTasks.links.map((link) => {
                            const task = playbookTasks.tasks.find((t) => t.id === link.taskId)
                            return (
                              <li
                                key={link.id}
                                className="flex flex-wrap items-center gap-2 rounded-[16px] bg-surface-2 p-3"
                              >
                                <Badge tone="secondary">{link.playbookKey}</Badge>
                                <span className="font-medium text-ink-primary">
                                  {task?.title ?? link.taskId}
                                </span>
                                {task?.status ? (
                                  <span className="capitalize text-ink-muted">{task.status}</span>
                                ) : null}
                                <Link
                                  href={`/app/tasks/${link.taskId}`}
                                  className="ml-auto font-semibold text-ink-primary hover:underline"
                                >
                                  View task
                                </Link>
                              </li>
                            )
                          })}
                        </ul>
                      )}
                    </div>
                  ),
                },
              ]}
            />
          </Card>
        }
        side={
          <>
            {latest ? (
              <HealthHero
                latest={latest}
                recomputing={recomputing}
                onRecompute={canUpdate ? () => void recompute() : undefined}
              />
            ) : (
              <Card aria-labelledby="health-empty-title">
                <CardHeader
                  id="health-empty-title"
                  title="Health score"
                  subtitle="Not computed yet"
                />
                <p className="text-sm text-ink-secondary">
                  Score this account from recent activity and open deals.
                </p>
                {canUpdate ? (
                  <Button
                    className="mt-4"
                    variant="secondary"
                    onClick={() => void recompute()}
                    disabled={recomputing}
                  >
                    {recomputing ? "Recomputing…" : "Recompute health"}
                  </Button>
                ) : null}
              </Card>
            )}
            <Card aria-labelledby="account-details-title">
              <CardHeader id="account-details-title" title="Details" />
              <PropertyList
                items={[
                  { label: "Company", value: account.companyId },
                  { label: "Owner", value: account.ownerId ?? "Unassigned" },
                  {
                    label: "Lifecycle",
                    value: (
                      <Badge tone={lifecycleTone(account.lifecycleStage)}>
                        {account.lifecycleStage.replace("_", " ")}
                      </Badge>
                    ),
                  },
                  {
                    label: "ARR",
                    value: <span className="tabular-nums">{formatCurrency(account.arr)}</span>,
                  },
                  { label: "Renewal", value: formatDate(account.renewalDate) },
                  { label: "Created", value: formatDate(account.createdAt) },
                ]}
              />
            </Card>
            {account.notes ? (
              <Card aria-labelledby="account-notes-title">
                <CardHeader id="account-notes-title" title="Notes" />
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink-secondary">
                  {account.notes}
                </p>
              </Card>
            ) : null}
          </>
        }
      />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${account.companyId}?`}
        description="The account moves to trash and can be restored."
        confirmLabel="Delete"
        danger
        onConfirm={() => void remove()}
      />
    </div>
  )
}
