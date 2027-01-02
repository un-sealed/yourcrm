"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import {
  Button,
  ConfirmDialog,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  RecordHeader,
  Select,
  Skeleton,
  Tabs,
  TextArea,
  TextField,
  Timeline,
  cn,
  toast,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch } from "@/lib/api-client"
import { useWorkspaceAccess } from "@/lib/use-me"
import {
  BackLink,
  Card,
  CardHeader,
  DetailGrid,
  Icon,
  PAGE_ICONS,
  PropertyList,
  QuickAction,
  RecordHero,
} from "@/components/page"
import { RecordFiles } from "@/components/files/record-files"
import {
  DEAL_STAGES,
  formatMoney,
  stageLabel,
  weightedValue,
  type Deal,
} from "../_components/deals-lib"

import { StageChip } from "../_components/stage-chip"

const OPEN_STAGES = DEAL_STAGES.filter((s) => s !== "won" && s !== "lost")

const CHECK_ICON = <path d="M20 6 9 17l-5-5" />
const CROSS_ICON = <path d="M18 6 6 18M6 6l12 12" />

/** Deal detail: hero with close actions, tabbed edit/timeline, night value card, stage progress. */
export default function DealDetailPage() {
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const id = params.id
  const [deal, setDeal] = useState<Deal | null>(null)
  const [tab, setTab] = useState("overview")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [name, setName] = useState("")
  const [amount, setAmount] = useState("")
  const [currency, setCurrency] = useState("USD")
  const [probability, setProbability] = useState("")
  const [closeDate, setCloseDate] = useState("")
  const [notes, setNotes] = useState("")
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const access = useWorkspaceAccess()
  const canUpdate = access.can("update")
  const [closeOpen, setCloseOpen] = useState<"won" | "lost" | null>(null)
  const [closeReason, setCloseReason] = useState("")
  const [closing, setClosing] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await apiFetch<Deal>(`/api/v1/deals/${id}`)
      setDeal(data)
      setName(data.name)
      setAmount(data.amount === null || data.amount === undefined ? "" : String(data.amount))
      setCurrency(data.currency)
      setProbability(
        data.probability === null || data.probability === undefined ? "" : String(data.probability),
      )
      setCloseDate(data.expectedCloseDate ?? "")
      setNotes(data.notes ?? "")
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load this deal.")
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (name.trim() === "") {
      toast({ title: "Update failed", description: "Deal name is required." })
      return
    }
    const parsedAmount = amount.trim() === "" ? null : Number(amount)
    if (parsedAmount !== null && (!Number.isFinite(parsedAmount) || parsedAmount < 0)) {
      toast({ title: "Update failed", description: "Amount must be zero or more." })
      return
    }
    const parsedProbability = probability.trim() === "" ? null : Number(probability)
    if (
      parsedProbability !== null &&
      (!Number.isInteger(parsedProbability) || parsedProbability < 0 || parsedProbability > 100)
    ) {
      toast({ title: "Update failed", description: "Probability must be 0–100." })
      return
    }
    setSaving(true)
    try {
      const updated = await apiFetch<Deal>(`/api/v1/deals/${id}`, {
        method: "PATCH",
        body: {
          name: name.trim(),
          amount: parsedAmount,
          currency: currency.trim() === "" ? null : currency.trim(),
          probability: parsedProbability,
          expectedCloseDate: closeDate.trim() === "" ? null : closeDate.trim(),
          notes: notes.trim() === "" ? null : notes.trim(),
        },
      })
      setDeal(updated)
      toast({ title: "Deal updated" })
    } catch (err) {
      toast({
        title: "Update failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setSaving(false)
    }
  }

  const moveStage = async (stage: string) => {
    try {
      const updated = await apiFetch<Deal>(`/api/v1/deals/${id}/stage`, {
        method: "POST",
        body: { stage },
      })
      setDeal(updated)
      toast({ title: "Deal moved", description: `Now in ${stageLabel(stage)}.` })
    } catch (err) {
      toast({
        title: "Move failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    }
  }

  const closeDeal = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!closeOpen) return
    setClosing(true)
    try {
      const updated = await apiFetch<Deal>(`/api/v1/deals/${id}/${closeOpen}`, {
        method: "POST",
        body: closeReason.trim() === "" ? {} : { closeReason: closeReason.trim() },
      })
      setDeal(updated)
      setCloseOpen(null)
      setCloseReason("")
      toast({ title: closeOpen === "won" ? "Deal won" : "Deal lost" })
    } catch (err) {
      toast({
        title: "Close failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setClosing(false)
    }
  }

  const remove = async () => {
    try {
      await apiFetch(`/api/v1/deals/${id}`, { method: "DELETE" })
      toast({ title: "Deal deleted", description: "It can be restored from trash." })
      router.push("/app/deals")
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
        aria-label="Loading deal"
      >
        <Skeleton className="h-8 w-28 rounded-pill" />
        <Skeleton className="h-[220px] w-full rounded-card" />
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <Skeleton className="h-[520px] rounded-card" />
          <div className="flex flex-col gap-4">
            <Skeleton className="h-[260px] rounded-card" />
            <Skeleton className="h-[220px] rounded-card" />
          </div>
        </div>
      </div>
    )
  }

  if (error !== null || deal === null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        <BackLink href="/app/deals" label="Deals" className="mb-4" />
        <Card>
          <ErrorState message={error ?? "This deal does not exist."} onRetry={() => void load()} />
        </Card>
      </div>
    )
  }

  const weighted = weightedValue(deal)
  const isClosed = deal.stage === "won" || deal.stage === "lost"
  const hasProbability = deal.probability !== null && deal.probability !== undefined
  const pct = hasProbability ? Math.max(0, Math.min(100, deal.probability ?? 0)) : 0
  const openIndex = OPEN_STAGES.indexOf(deal.stage as (typeof OPEN_STAGES)[number])

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/deals" label="Deals" className="mb-4" />

      <RecordHero
        name={deal.name}
        actions={
          <>
            {!isClosed && canUpdate ? (
              <>
                <QuickAction
                  label="Mark won"
                  icon={CHECK_ICON}
                  onClick={() => {
                    setCloseReason("")
                    setCloseOpen("won")
                  }}
                />
                <QuickAction
                  label="Mark lost"
                  icon={CROSS_ICON}
                  tone="plain"
                  onClick={() => {
                    setCloseReason("")
                    setCloseOpen("lost")
                  }}
                />
              </>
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
          title={deal.name}
          subtitle={`${formatMoney(deal.amount, deal.currency)}${deal.probability !== null && deal.probability !== undefined ? ` · ${deal.probability}%` : ""}`}
          status={{
            label: stageLabel(deal.stage),
            tone: deal.stage === "won" ? "success" : deal.stage === "lost" ? "destructive" : "info",
          }}
        />
      </RecordHero>

      <DetailGrid
        main={
          <Card>
            <Tabs
              value={tab}
              onValueChange={setTab}
              ariaLabel="Deal sections"
              items={[
                {
                  value: "overview",
                  label: "Overview",
                  content: (
                    <form
                      onSubmit={save}
                      aria-label="Edit deal"
                      className="flex flex-col gap-4 pt-1"
                    >
                      <fieldset disabled={!canUpdate} className="contents">
                        <Field label="Deal name" htmlFor="deal-name">
                          <TextField
                            id="deal-name"
                            value={name}
                            onChange={(e) => setName(e.currentTarget.value)}
                          />
                        </Field>
                        <div className="grid gap-4 sm:grid-cols-2">
                          <Field label="Amount" htmlFor="deal-amount">
                            <TextField
                              id="deal-amount"
                              type="number"
                              min="0"
                              step="0.01"
                              value={amount}
                              onChange={(e) => setAmount(e.currentTarget.value)}
                            />
                          </Field>
                          <Field label="Currency" htmlFor="deal-currency">
                            <TextField
                              id="deal-currency"
                              value={currency}
                              onChange={(e) => setCurrency(e.currentTarget.value)}
                              maxLength={3}
                            />
                          </Field>
                          <Field label="Probability (%)" htmlFor="deal-probability">
                            <TextField
                              id="deal-probability"
                              type="number"
                              min="0"
                              max="100"
                              step="1"
                              value={probability}
                              onChange={(e) => setProbability(e.currentTarget.value)}
                            />
                          </Field>
                          <Field label="Expected close" htmlFor="deal-close-date">
                            <TextField
                              id="deal-close-date"
                              type="date"
                              value={closeDate}
                              onChange={(e) => setCloseDate(e.currentTarget.value)}
                            />
                          </Field>
                        </div>
                        <Field label="Stage" htmlFor="deal-stage">
                          <Select
                            id="deal-stage"
                            value={deal.stage}
                            onChange={(e) => {
                              if (e.currentTarget.value !== deal.stage) {
                                void moveStage(e.currentTarget.value)
                              }
                            }}
                            options={OPEN_STAGES.map((s) => ({ value: s, label: stageLabel(s) }))}
                          />
                        </Field>
                        <Field label="Notes" htmlFor="deal-notes">
                          <TextArea
                            id="deal-notes"
                            rows={5}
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
                      </fieldset>
                    </form>
                  ),
                },
                {
                  value: "activity",
                  label: "Activity",
                  content: (
                    <div className="pt-2">
                      <Timeline
                        items={[
                          {
                            id: "created",
                            actor: "System",
                            timestamp: new Date(deal.createdAt).toLocaleString(),
                            dateTime: deal.createdAt,
                            body: `Deal created in ${stageLabel(deal.stage)}.`,
                          },
                          {
                            id: "updated",
                            actor: "System",
                            timestamp: new Date(deal.updatedAt).toLocaleString(),
                            dateTime: deal.updatedAt,
                            body: "Deal last updated.",
                          },
                        ]}
                      />
                    </div>
                  ),
                },
              ]}
            />
          </Card>
        }
        side={
          <>
            <section
              aria-labelledby="deal-value-title"
              className="relative overflow-hidden rounded-card bg-night p-6 text-night-ink ring-1 ring-inset ring-night-border"
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -bottom-32 -left-16 h-64 w-80 rounded-full bg-volt/20 blur-3xl"
              />
              <div className="relative flex items-center justify-between gap-3">
                <h2
                  id="deal-value-title"
                  className="flex items-center gap-2 text-[14px] text-night-ink-muted"
                >
                  <span aria-hidden="true" className="h-2 w-2 rounded-full bg-volt" />
                  Value &amp; forecast
                </h2>
                <span className="rounded-pill border border-night-border bg-night-2 px-2.5 py-1 text-[11px] font-semibold tracking-wide">
                  {deal.currency}
                </span>
              </div>
              <p className="relative mt-4 text-[40px] font-light leading-none tracking-[-0.035em]">
                {formatMoney(deal.amount, deal.currency)}
              </p>
              <p className="relative mt-2 text-[13px] text-night-ink-muted">Amount</p>
              <div className="relative mt-6">
                <div className="flex items-baseline justify-between gap-3 text-[13px]">
                  <span className="text-night-ink-muted">Probability</span>
                  <span className="font-semibold tabular-nums">
                    {hasProbability ? `${deal.probability}%` : "—"}
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-label="Win probability"
                  aria-valuenow={pct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="hatch-night mt-2.5 flex h-3 w-full overflow-hidden rounded-pill bg-night-2"
                >
                  <span className="h-full rounded-pill bg-volt" style={{ width: `${pct}%` }} />
                </div>
              </div>
              <dl className="relative mt-5 grid grid-cols-2 gap-3 text-[13px]">
                <div className="rounded-[16px] bg-night-2 p-3">
                  <dt className="text-night-ink-muted">Weighted value</dt>
                  <dd className="mt-1 font-semibold">
                    {weighted === null ? "—" : formatMoney(weighted, deal.currency)}
                  </dd>
                </div>
                <div className="rounded-[16px] bg-night-2 p-3">
                  <dt className="text-night-ink-muted">Expected close</dt>
                  <dd className="mt-1 font-semibold tabular-nums">
                    {deal.expectedCloseDate ?? "—"}
                  </dd>
                </div>
              </dl>
            </section>

            <Card aria-labelledby="deal-stage-title">
              <CardHeader
                id="deal-stage-title"
                title="Pipeline & stage"
                action={<StageChip stage={deal.stage} />}
              />
              <ol aria-label="Stage progress" className="mb-5 flex gap-1">
                {OPEN_STAGES.map((s, i) => {
                  const done = deal.stage === "won" || (openIndex >= 0 && i <= openIndex)
                  return (
                    <li key={s} className="min-w-0 flex-1">
                      <span
                        aria-hidden="true"
                        className={cn(
                          "block h-1.5 rounded-pill",
                          done ? "bg-brand" : deal.stage === "lost" ? "bg-bad-soft" : "hatch",
                        )}
                      />
                      <span
                        className={cn(
                          "mt-1.5 block truncate text-[11px]",
                          s === deal.stage ? "font-semibold text-ink-primary" : "text-ink-muted",
                        )}
                      >
                        {stageLabel(s)}
                        {s === deal.stage ? <span className="sr-only"> (current)</span> : null}
                      </span>
                    </li>
                  )
                })}
              </ol>
              <Field label="Move stage" htmlFor="deal-move-stage">
                <Select
                  id="deal-move-stage"
                  value={deal.stage}
                  disabled={!canUpdate}
                  title={access.reason("update") ?? undefined}
                  onChange={(e) => {
                    if (e.currentTarget.value !== deal.stage) {
                      void moveStage(e.currentTarget.value)
                    }
                  }}
                  options={DEAL_STAGES.map((s) => ({ value: s, label: stageLabel(s) }))}
                />
              </Field>
              <PropertyList
                className="mt-5"
                items={[
                  {
                    label: "Pipeline",
                    value: deal.pipelineId ? (
                      <Link
                        href={`/app/pipelines/${deal.pipelineId}`}
                        className="font-mono text-xs text-ink-primary underline-offset-2 hover:underline"
                      >
                        {deal.pipelineId}
                      </Link>
                    ) : null,
                  },
                  ...(deal.closeReason ? [{ label: "Close reason", value: deal.closeReason }] : []),
                  { label: "Created", value: new Date(deal.createdAt).toLocaleDateString() },
                ]}
              />
            </Card>

            <RecordFiles subjectType="deal" subjectId={id} />
            <Card aria-labelledby="deal-related-title">
              <CardHeader id="deal-related-title" title="Related" />
              {deal.personId === null && deal.companyId === null ? (
                <EmptyState
                  className="py-6"
                  title="No related records"
                  description="Link a person or company when creating or editing this deal."
                />
              ) : (
                <ul className="flex flex-col gap-2">
                  {[
                    deal.personId
                      ? {
                          key: "person",
                          label: "Person",
                          id: deal.personId,
                          href: `/app/people/${deal.personId}`,
                        }
                      : null,
                    deal.companyId
                      ? {
                          key: "company",
                          label: "Company",
                          id: deal.companyId,
                          href: `/app/companies/${deal.companyId}`,
                        }
                      : null,
                  ]
                    .filter(
                      (r): r is { key: string; label: string; id: string; href: string } =>
                        r !== null,
                    )
                    .map((r) => (
                      <li key={r.key}>
                        <Link
                          href={r.href}
                          className="group flex items-center gap-3 rounded-[16px] bg-surface-2 p-3 transition-colors hover:bg-border"
                        >
                          <span className="w-16 shrink-0 text-[12px] text-ink-muted">
                            {r.label}
                          </span>
                          <span className="min-w-0 flex-1 truncate font-mono text-xs text-ink-primary group-hover:underline">
                            {r.id}
                          </span>
                          <Icon className="h-4 w-4 text-ink-muted">{PAGE_ICONS.arrowRight}</Icon>
                        </Link>
                      </li>
                    ))}
                </ul>
              )}
            </Card>
          </>
        }
      />

      <Dialog
        open={closeOpen !== null}
        onOpenChange={(open) => {
          if (!open) setCloseOpen(null)
        }}
        title={closeOpen === "won" ? "Mark deal as won" : "Mark deal as lost"}
        description="The stage changes and the team is notified through the domain event."
      >
        <form onSubmit={closeDeal} className="mt-4 flex flex-col gap-4">
          <Field label="Reason" htmlFor="deal-close-reason">
            <TextField
              id="deal-close-reason"
              value={closeReason}
              onChange={(e) => setCloseReason(e.currentTarget.value)}
              placeholder={closeOpen === "won" ? "Signed the contract" : "Chose a competitor"}
            />
          </Field>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" onClick={() => setCloseOpen(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={closing}>
              {closing ? "Saving…" : closeOpen === "won" ? "Mark won" : "Mark lost"}
            </Button>
          </div>
        </form>
      </Dialog>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${deal.name}?`}
        description="The deal moves to trash and can be restored."
        confirmLabel="Delete"
        danger
        onConfirm={() => void remove()}
      />
    </div>
  )
}
