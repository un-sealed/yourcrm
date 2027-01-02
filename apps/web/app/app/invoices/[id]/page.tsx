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
  Select,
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
  QuickAction,
  RecordHero,
} from "@/components/page"
import { formatMoney, statusLabel, statusTone, type InvoiceDetail } from "../types"
import { DocumentSheet } from "../_components/document-sheet"

const SEND_ICON = <path d="M22 2 11 13M22 2l-7 20-4-9-9-4z" />

const STATUS_OPTIONS = [
  { value: "draft", label: "Draft" },
  { value: "sent", label: "Sent" },
  { value: "paid", label: "Paid" },
  { value: "void", label: "Void" },
]

const METHOD_OPTIONS = [
  { value: "cash", label: "Cash" },
  { value: "card", label: "Card" },
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "upi", label: "UPI" },
  { value: "other", label: "Other" },
]

/** Invoice detail: hero, the invoice as a document card, payments + edit aside. */
export default function InvoiceDetailPage() {
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const id = params.id
  const [invoice, setInvoice] = useState<InvoiceDetail | null>(null)
  const [tab, setTab] = useState("overview")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notes, setNotes] = useState("")
  const [dueDate, setDueDate] = useState("")
  const [status, setStatus] = useState("draft")
  const [saving, setSaving] = useState(false)
  const [sending, setSending] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const access = useWorkspaceAccess()
  const canUpdate = access.can("update")
  const [payAmount, setPayAmount] = useState("")
  const [payMethod, setPayMethod] = useState("other")
  const [paying, setPaying] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await apiFetch<InvoiceDetail>(`/api/v1/invoices/${id}`)
      setInvoice(data)
      setNotes(data.notes ?? "")
      setDueDate(data.dueDate ?? "")
      setStatus(data.status)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load this invoice.")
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
      const updated = await apiFetch<InvoiceDetail>(`/api/v1/invoices/${id}`, {
        method: "PATCH",
        body: {
          notes: notes.trim() === "" ? null : notes.trim(),
          dueDate: dueDate.trim() === "" ? null : dueDate.trim(),
          status,
        },
      })
      // PATCH returns the scalar record; reload for the full detail + totals.
      setStatus(updated.status)
      await load()
      toast({ title: "Invoice updated" })
    } catch (err) {
      toast({
        title: "Update failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setSaving(false)
    }
  }

  const send = async () => {
    setSending(true)
    try {
      const updated = await apiFetch<InvoiceDetail>(`/api/v1/invoices/${id}/send`, {
        method: "POST",
      })
      setStatus(updated.status)
      await load()
      toast({ title: "Invoice sent" })
    } catch (err) {
      toast({
        title: "Send failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setSending(false)
    }
  }

  const recordPayment = async (e: React.FormEvent) => {
    e.preventDefault()
    const amountCents = Math.round(Number.parseFloat(payAmount) * 100)
    if (!Number.isInteger(amountCents) || amountCents < 1) {
      toast({ title: "Invalid amount", description: "Enter an amount greater than zero." })
      return
    }
    setPaying(true)
    try {
      await apiFetch(`/api/v1/invoices/${id}/payments`, {
        method: "POST",
        body: { amountCents, method: payMethod },
      })
      setPayAmount("")
      await load()
      toast({ title: "Payment recorded" })
    } catch (err) {
      toast({
        title: "Payment failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setPaying(false)
    }
  }

  const remove = async () => {
    try {
      await apiFetch(`/api/v1/invoices/${id}`, { method: "DELETE" })
      toast({ title: "Invoice deleted", description: "It can be restored from trash." })
      router.push("/app/invoices")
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
        aria-label="Loading invoice"
      >
        <Skeleton className="h-8 w-28 rounded-pill" />
        <Skeleton className="h-[200px] w-full rounded-card" />
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <Skeleton className="h-[560px] rounded-card" />
          <div className="flex flex-col gap-4">
            <Skeleton className="h-[320px] rounded-card" />
            <Skeleton className="h-[300px] rounded-card" />
          </div>
        </div>
      </div>
    )
  }

  if (error !== null || invoice === null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        <BackLink href="/app/invoices" label="Invoices" className="mb-4" />
        <Card>
          <ErrorState
            message={error ?? "This invoice does not exist."}
            onRetry={() => void load()}
          />
        </Card>
      </div>
    )
  }

  const label = statusLabel(invoice.status, invoice.totals.overdue)
  const money = (cents: number) => formatMoney(cents, invoice.currency)
  const paidPct =
    invoice.totals.totalCents > 0
      ? Math.round(Math.min(1, invoice.totals.paidCents / invoice.totals.totalCents) * 100)
      : 0

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/invoices" label="Invoices" className="mb-4" />

      <RecordHero
        name={invoice.number}
        actions={
          <>
            {canUpdate && invoice.status === "draft" ? (
              <QuickAction
                label={sending ? "Sending…" : "Send"}
                icon={SEND_ICON}
                onClick={() => {
                  if (!sending) void send()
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
          title={invoice.number}
          subtitle={`${formatMoney(invoice.totals.totalCents, invoice.currency)} · ${formatMoney(invoice.totals.balanceDueCents, invoice.currency)} due`}
          status={{ label, tone: statusTone(invoice.status, invoice.totals.overdue) }}
        />
      </RecordHero>

      <DetailGrid
        main={
          <Card>
            <Tabs
              value={tab}
              onValueChange={setTab}
              ariaLabel="Invoice sections"
              items={[
                {
                  value: "overview",
                  label: "Overview",
                  content: (
                    <DocumentSheet
                      kind="Invoice"
                      number={invoice.number}
                      status={
                        <Badge tone={statusTone(invoice.status, invoice.totals.overdue)}>
                          {label}
                        </Badge>
                      }
                      meta={[
                        {
                          label: "Issued",
                          value:
                            invoice.issueDate ?? new Date(invoice.createdAt).toLocaleDateString(),
                        },
                        { label: "Due date", value: invoice.dueDate },
                        { label: "Currency", value: invoice.currency },
                      ]}
                      lineItems={invoice.lineItems}
                      formatCents={money}
                      emptyLines={
                        <EmptyState
                          className="rounded-[18px] bg-surface-2 py-10"
                          title="No line items"
                          description="This invoice has no line items yet."
                        />
                      }
                      rows={[
                        { label: "Total", value: money(invoice.totals.totalCents), strong: true },
                        {
                          label: "Paid",
                          value:
                            invoice.totals.paidCents > 0
                              ? `−${money(invoice.totals.paidCents)}`
                              : money(invoice.totals.paidCents),
                        },
                      ]}
                      total={{
                        label: "Balance due",
                        value: money(invoice.totals.balanceDueCents),
                        badge: invoice.totals.overdue ? (
                          <Badge tone="destructive">Overdue</Badge>
                        ) : undefined,
                      }}
                      footer={
                        invoice.notes ? (
                          <div className="rounded-[16px] bg-surface-2 p-4">
                            <h3 className="text-[12px] font-semibold text-ink-muted">Notes</h3>
                            <p className="mt-1 whitespace-pre-wrap text-sm text-ink-primary">
                              {invoice.notes}
                            </p>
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
                            timestamp: new Date(invoice.createdAt).toLocaleString(),
                            dateTime: invoice.createdAt,
                            body: `Invoice ${invoice.number} created.`,
                          },
                          {
                            id: "updated",
                            actor: "System",
                            timestamp: new Date(invoice.updatedAt).toLocaleString(),
                            dateTime: invoice.updatedAt,
                            body: "Invoice last updated.",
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
            <Card aria-labelledby="invoice-payments-title">
              <CardHeader
                id="invoice-payments-title"
                title="Payments"
                subtitle={`${money(invoice.totals.paidCents)} of ${money(invoice.totals.totalCents)} paid`}
              />
              <div
                role="progressbar"
                aria-label="Share of invoice paid"
                aria-valuenow={paidPct}
                aria-valuemin={0}
                aria-valuemax={100}
                className="hatch mb-5 flex h-2.5 w-full overflow-hidden rounded-pill"
              >
                <span className="h-full rounded-pill bg-brand" style={{ width: `${paidPct}%` }} />
              </div>
              {invoice.payments.length === 0 ? (
                <EmptyState
                  className="py-6"
                  title="No payments recorded"
                  description="Record a manual payment below when money arrives."
                />
              ) : (
                <ul className="flex flex-col gap-2">
                  {invoice.payments.map((payment) => (
                    <li
                      key={payment.id}
                      className="flex items-center justify-between gap-3 rounded-[16px] bg-surface-2 px-3 py-2.5 text-sm"
                    >
                      <span className="min-w-0">
                        <span className="block font-semibold capitalize text-ink-primary">
                          {payment.method.replace(/_/g, " ")}
                        </span>
                        {payment.reference || payment.paidAt ? (
                          <span className="block truncate text-[12px] text-ink-muted">
                            {[
                              payment.paidAt ? new Date(payment.paidAt).toLocaleDateString() : null,
                              payment.reference,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        ) : null}
                      </span>
                      <span className="font-semibold tabular-nums text-ink-primary">
                        {formatMoney(payment.amountCents, payment.currency)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {access.can("create") && invoice.totals.balanceDueCents > 0 ? (
                <form
                  onSubmit={recordPayment}
                  aria-label="Record payment"
                  className="mt-5 flex flex-col gap-3 border-t border-border pt-5"
                >
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="Amount" htmlFor="payment-amount">
                      <TextField
                        id="payment-amount"
                        value={payAmount}
                        onChange={(e) => setPayAmount(e.currentTarget.value)}
                        placeholder="0.00"
                        inputMode="decimal"
                      />
                    </Field>
                    <Field label="Method" htmlFor="payment-method">
                      <Select
                        id="payment-method"
                        value={payMethod}
                        onChange={(e) => setPayMethod(e.currentTarget.value)}
                        options={METHOD_OPTIONS}
                      />
                    </Field>
                  </div>
                  <div>
                    <Button type="submit" disabled={paying}>
                      {paying ? "Saving…" : "Record payment"}
                    </Button>
                  </div>
                </form>
              ) : null}
            </Card>

            <Card aria-labelledby="invoice-edit-title">
              <CardHeader id="invoice-edit-title" title="Edit" />
              <form onSubmit={save} aria-label="Edit invoice" className="flex flex-col gap-4">
                <fieldset disabled={!canUpdate} className="contents">
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="Due date" htmlFor="invoice-due-date">
                      <TextField
                        id="invoice-due-date"
                        type="date"
                        value={dueDate}
                        onChange={(e) => setDueDate(e.currentTarget.value)}
                      />
                    </Field>
                    <Field label="Status" htmlFor="invoice-status">
                      <Select
                        id="invoice-status"
                        value={status}
                        onChange={(e) => setStatus(e.currentTarget.value)}
                        options={STATUS_OPTIONS}
                      />
                    </Field>
                  </div>
                  <Field label="Notes" htmlFor="invoice-notes">
                    <TextArea
                      id="invoice-notes"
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
          </>
        }
      />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${invoice.number}?`}
        description="The invoice moves to trash and can be restored."
        confirmLabel="Delete"
        danger
        onConfirm={() => void remove()}
      />
    </div>
  )
}
