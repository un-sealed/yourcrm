"use client"

import { useCallback, useEffect, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  RecordHeader,
  Skeleton,
  Tabs,
  TextArea,
  TextField,
  Timeline,
  toast,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch } from "@/lib/api-client"
import { useWorkspaceAccess } from "@/lib/use-me"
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
import { formatMoney, statusTone, type QuoteDetail } from "../types"
import { DocumentSheet } from "../_components/document-sheet"

const SEND_ICON = <path d="M22 2 11 13M22 2l-7 20-4-9-9-4z" />
const CHECK_ICON = <path d="M20 6 9 17l-5-5" />
const CROSS_ICON = <path d="M18 6 6 18M6 6l12 12" />

/**
 * Quote detail: hero, the quote as a document card, edit + facts aside, lifecycle
 * actions (send/accept/reject), delete. Totals shown here are always the
 * server's `totals` from the detail response — the page never computes or
 * edits them itself. PDF generation is explicitly out of scope (spec 19).
 */
export default function QuoteDetailPage() {
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const id = params.id
  const [quote, setQuote] = useState<QuoteDetail | null>(null)
  const [tab, setTab] = useState("overview")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [terms, setTerms] = useState("")
  const [notes, setNotes] = useState("")
  const [expiresAt, setExpiresAt] = useState("")
  const [saving, setSaving] = useState(false)
  const [transitioning, setTransitioning] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const access = useWorkspaceAccess()
  const canUpdate = access.can("update")

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await apiFetch<QuoteDetail>(`/api/v1/quotes/${id}`)
      setQuote(data)
      setTerms(data.terms ?? "")
      setNotes(data.notes ?? "")
      setExpiresAt(data.expiresAt ?? "")
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load this quote.")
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
      await apiFetch<QuoteDetail>(`/api/v1/quotes/${id}`, {
        method: "PATCH",
        body: {
          terms: terms.trim() === "" ? null : terms.trim(),
          notes: notes.trim() === "" ? null : notes.trim(),
          expiresAt: expiresAt.trim() === "" ? null : expiresAt.trim(),
        },
      })
      await load()
      toast({ title: "Quote updated" })
    } catch (err) {
      toast({
        title: "Update failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setSaving(false)
    }
  }

  const doTransition = async (action: "send" | "accept" | "reject") => {
    setTransitioning(true)
    try {
      await apiFetch<QuoteDetail>(`/api/v1/quotes/${id}/${action}`, { method: "POST" })
      await load()
      toast({ title: `Quote ${action === "send" ? "sent" : action + "ed"}` })
    } catch (err) {
      toast({
        title: "That transition isn't allowed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setTransitioning(false)
    }
  }

  const remove = async () => {
    try {
      await apiFetch(`/api/v1/quotes/${id}`, { method: "DELETE" })
      toast({ title: "Quote deleted", description: "It can be restored from trash." })
      router.push("/app/quotes")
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
        aria-label="Loading quote"
      >
        <Skeleton className="h-8 w-28 rounded-pill" />
        <Skeleton className="h-[200px] w-full rounded-card" />
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <Skeleton className="h-[560px] rounded-card" />
          <div className="flex flex-col gap-4">
            <Skeleton className="h-[360px] rounded-card" />
            <Skeleton className="h-[220px] rounded-card" />
          </div>
        </div>
      </div>
    )
  }

  if (error !== null || quote === null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        <BackLink href="/app/quotes" label="Quotes" className="mb-4" />
        <Card>
          <ErrorState message={error ?? "This quote does not exist."} onRetry={() => void load()} />
        </Card>
      </div>
    )
  }

  const money = (cents: number) => formatMoney(cents, quote.currency)
  const transition = (action: "send" | "accept" | "reject") => {
    if (!transitioning) void doTransition(action)
  }

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/quotes" label="Quotes" className="mb-4" />

      <RecordHero
        name={quote.number}
        actions={
          <>
            {canUpdate && quote.status === "draft" ? (
              <QuickAction
                label={transitioning ? "Sending…" : "Send"}
                icon={SEND_ICON}
                onClick={() => transition("send")}
              />
            ) : null}
            {canUpdate && quote.status === "sent" ? (
              <>
                <QuickAction
                  label="Accept"
                  icon={CHECK_ICON}
                  onClick={() => transition("accept")}
                />
                <QuickAction
                  label="Reject"
                  icon={CROSS_ICON}
                  tone="plain"
                  onClick={() => transition("reject")}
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
          title={quote.number}
          subtitle={`${formatMoney(quote.totals.grandTotalCents, quote.currency)} total`}
          status={{ label: quote.status, tone: statusTone(quote.status) }}
        />
      </RecordHero>

      <DetailGrid
        main={
          <Card>
            <Tabs
              value={tab}
              onValueChange={setTab}
              ariaLabel="Quote sections"
              items={[
                {
                  value: "overview",
                  label: "Overview",
                  content: (
                    <DocumentSheet
                      kind="Quote"
                      number={quote.number}
                      status={<Badge tone={statusTone(quote.status)}>{quote.status}</Badge>}
                      meta={[
                        { label: "Issued", value: new Date(quote.createdAt).toLocaleDateString() },
                        { label: "Expires", value: quote.expiresAt },
                        { label: "Currency", value: quote.currency },
                      ]}
                      lineItems={quote.lineItems}
                      formatCents={money}
                      emptyLines={
                        <EmptyState
                          className="rounded-[18px] bg-surface-2 py-10"
                          title="No line items"
                          description="This quote has no line items yet."
                        />
                      }
                      rows={[
                        {
                          label: "Subtotal",
                          value: money(quote.totals.subtotalCents),
                          strong: true,
                        },
                        {
                          label: "Discount",
                          value:
                            quote.totals.discountCents > 0
                              ? `−${money(quote.totals.discountCents)}`
                              : money(quote.totals.discountCents),
                        },
                        { label: "Tax", value: money(quote.totals.taxCents) },
                      ]}
                      total={{ label: "Grand total", value: money(quote.totals.grandTotalCents) }}
                      footer={
                        quote.terms || quote.notes ? (
                          <div className="grid gap-3 sm:grid-cols-2">
                            {quote.terms ? (
                              <div className="rounded-[16px] bg-surface-2 p-4">
                                <h3 className="text-[12px] font-semibold text-ink-muted">Terms</h3>
                                <p className="mt-1 whitespace-pre-wrap text-sm text-ink-primary">
                                  {quote.terms}
                                </p>
                              </div>
                            ) : null}
                            {quote.notes ? (
                              <div className="rounded-[16px] bg-surface-2 p-4">
                                <h3 className="text-[12px] font-semibold text-ink-muted">Notes</h3>
                                <p className="mt-1 whitespace-pre-wrap text-sm text-ink-primary">
                                  {quote.notes}
                                </p>
                              </div>
                            ) : null}
                          </div>
                        ) : null
                      }
                    />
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
                            timestamp: new Date(quote.createdAt).toLocaleString(),
                            dateTime: quote.createdAt,
                            body: `Quote ${quote.number} created.`,
                          },
                          {
                            id: "updated",
                            actor: "System",
                            timestamp: new Date(quote.updatedAt).toLocaleString(),
                            dateTime: quote.updatedAt,
                            body: "Quote last updated.",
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
            <Card aria-labelledby="quote-edit-title">
              <CardHeader id="quote-edit-title" title="Edit" />
              <form onSubmit={save} aria-label="Edit quote" className="flex flex-col gap-4">
                <fieldset disabled={!canUpdate} className="contents">
                  <Field label="Expires" htmlFor="quote-expires-at">
                    <TextField
                      id="quote-expires-at"
                      type="date"
                      value={expiresAt}
                      onChange={(e) => setExpiresAt(e.currentTarget.value)}
                    />
                  </Field>
                  <Field label="Terms" htmlFor="quote-terms">
                    <TextArea
                      id="quote-terms"
                      value={terms}
                      onChange={(e) => setTerms(e.currentTarget.value)}
                    />
                  </Field>
                  <Field label="Notes" htmlFor="quote-notes">
                    <TextArea
                      id="quote-notes"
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
            </Card>
            <Card aria-labelledby="quote-about-title">
              <CardHeader id="quote-about-title" title="About" />
              <PropertyList
                items={[
                  { label: "Status", value: <span className="capitalize">{quote.status}</span> },
                  {
                    label: "Line items",
                    value: <span className="tabular-nums">{quote.lineItems.length}</span>,
                  },
                  {
                    label: "Tax rate",
                    value: <span className="tabular-nums">{quote.taxRateBps / 100}%</span>,
                  },
                  { label: "Created", value: new Date(quote.createdAt).toLocaleDateString() },
                  { label: "Last updated", value: new Date(quote.updatedAt).toLocaleDateString() },
                ]}
              />
            </Card>
          </>
        }
      />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${quote.number}?`}
        description="The quote moves to trash and can be restored."
        confirmLabel="Delete"
        danger
        onConfirm={() => void remove()}
      />
    </div>
  )
}
