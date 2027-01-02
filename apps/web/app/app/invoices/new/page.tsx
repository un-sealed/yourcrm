"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Button, Field, TextArea, TextField, toast } from "@unsealed-crm/ui"
import { useUnsavedGuard } from "@/components/use-unsaved-guard"
import { FormActions, FormCard, FormPage, FormSection, PageHeader } from "@/components/page"
import { ApiError, apiFetch } from "@/lib/api-client"
import { RequireWorkspaceAccess } from "@/components/access-gate"
import type { InvoiceDetail } from "../types"
import { LineItemsEditor } from "../_components/line-items-editor"

type DraftLine = { description: string; quantity: string; unitAmount: string }

const EMPTY_LINE: DraftLine = { description: "", quantity: "1", unitAmount: "0.00" }

/** Create-invoice form: details, line items and notes as form sections. */
function NewInvoiceForm() {
  const router = useRouter()
  const [number, setNumber] = useState("")
  const [currency, setCurrency] = useState("USD")
  const [dueDate, setDueDate] = useState("")
  const [notes, setNotes] = useState("")
  const [lines, setLines] = useState<DraftLine[]>([{ ...EMPTY_LINE }])
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const dirty = number !== "" || notes !== "" || lines.some((l) => l.description !== "")
  useUnsavedGuard(dirty && !saving)

  const setLine = (index: number, patch: Partial<DraftLine>) => {
    setLines((prev) => prev.map((line, i) => (i === index ? { ...line, ...patch } : line)))
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (number.trim() === "") {
      setFieldError("Invoice number is required.")
      return
    }
    const lineItems: { description: string; quantity: number; unitAmountCents: number }[] = []
    for (const line of lines) {
      if (line.description.trim() === "") continue
      const quantity = Number.parseInt(line.quantity, 10)
      const unitAmountCents = Math.round(Number.parseFloat(line.unitAmount) * 100)
      if (!Number.isInteger(quantity) || quantity < 1) {
        setFieldError("Line quantities must be positive whole numbers.")
        return
      }
      if (!Number.isInteger(unitAmountCents) || unitAmountCents < 0) {
        setFieldError("Line unit amounts must be zero or more (e.g. 25.00).")
        return
      }
      lineItems.push({ description: line.description.trim(), quantity, unitAmountCents })
    }
    setFieldError(null)
    setSaving(true)
    try {
      const invoice = await apiFetch<InvoiceDetail>("/api/v1/invoices", {
        method: "POST",
        body: {
          number: number.trim(),
          ...(currency.trim() === "" ? {} : { currency: currency.trim().toUpperCase() }),
          ...(dueDate.trim() === "" ? {} : { dueDate: dueDate.trim() }),
          ...(notes.trim() === "" ? {} : { notes: notes.trim() }),
          lineItems,
        },
      })
      toast({ title: "Invoice created", description: `${number.trim()} was added.` })
      router.push(`/app/invoices/${invoice.id}`)
    } catch (err) {
      setFieldError(err instanceof ApiError ? err.message : "Could not create the invoice.")
      setSaving(false)
    }
  }

  return (
    <FormPage>
      <PageHeader
        back={{ href: "/app/invoices", label: "Invoices" }}
        title="New invoice"
        description="Bill a customer. Totals and balance are calculated by the server when you save."
      />
      <form onSubmit={submit}>
        <FormCard>
          <FormSection
            title="Details"
            description="The number and due date your customer will see."
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Invoice number" htmlFor="invoice-number" required error={fieldError}>
                <TextField
                  id="invoice-number"
                  value={number}
                  onChange={(e) => setNumber(e.currentTarget.value)}
                  placeholder="INV-001"
                  required
                  invalid={fieldError !== null && number.trim() === ""}
                />
              </Field>
              <Field label="Currency" htmlFor="invoice-currency">
                <TextField
                  id="invoice-currency"
                  value={currency}
                  onChange={(e) => setCurrency(e.currentTarget.value)}
                  placeholder="USD"
                  maxLength={3}
                />
              </Field>
            </div>
            <Field label="Due date" htmlFor="invoice-due-date">
              <TextField
                id="invoice-due-date"
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.currentTarget.value)}
              />
            </Field>
          </FormSection>
          <FormSection
            title="Line items"
            description="What you are billing for. Empty rows are skipped."
          >
            <LineItemsEditor
              lines={lines}
              setLine={setLine}
              onAdd={() => setLines((prev) => [...prev, { ...EMPTY_LINE }])}
              onRemove={(index) => setLines((prev) => prev.filter((_, i) => i !== index))}
            />
          </FormSection>
          <FormSection
            title="Notes"
            description="Payment terms or anything else worth noting. Optional."
          >
            <Field label="Notes" htmlFor="invoice-notes">
              <TextArea
                id="invoice-notes"
                value={notes}
                onChange={(e) => setNotes(e.currentTarget.value)}
                placeholder="Payment terms, tax notes…"
              />
            </Field>
          </FormSection>
        </FormCard>
        <FormActions>
          <Button type="button" variant="ghost" onClick={() => router.push("/app/invoices")}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Create invoice"}
          </Button>
        </FormActions>
      </form>
    </FormPage>
  )
}

export default function NewInvoicePage() {
  return (
    <RequireWorkspaceAccess action="create" title="New invoice" eyebrow="Invoices">
      <NewInvoiceForm />
    </RequireWorkspaceAccess>
  )
}
