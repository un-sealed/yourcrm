"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Button, Field, Select, TextArea, TextField, toast } from "@unsealed-crm/ui"
import { useUnsavedGuard } from "@/components/use-unsaved-guard"
import { FormActions, FormCard, FormPage, FormSection, PageHeader } from "@/components/page"
import { ApiError, apiFetch } from "@/lib/api-client"
import { RequireWorkspaceAccess } from "@/components/access-gate"
import type { QuoteDetail } from "../types"
import { LineItemsEditor } from "../_components/line-items-editor"

type DraftLine = { description: string; quantity: string; unitAmount: string; productId: string }

const EMPTY_LINE: DraftLine = { description: "", quantity: "1", unitAmount: "0.00", productId: "" }

const DISCOUNT_OPTIONS = [
  { value: "none", label: "No discount" },
  { value: "percent", label: "Percent" },
  { value: "fixed", label: "Fixed amount" },
]

/**
 * Create-quote form: details, line items, discount/tax and terms as form
 * sections. Totals are never entered here — they are always
 * computed server-side from the line items plus discount/tax on save (see
 * `computeQuoteTotals` in the quotes domain service), and the detail page shows
 * the server's numbers, never a client guess.
 */
function NewQuoteForm() {
  const router = useRouter()
  const [number, setNumber] = useState("")
  const [currency, setCurrency] = useState("USD")
  const [expiresAt, setExpiresAt] = useState("")
  const [discountType, setDiscountType] = useState("none")
  const [discountInput, setDiscountInput] = useState("0")
  const [taxRateInput, setTaxRateInput] = useState("0")
  const [terms, setTerms] = useState("")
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
      setFieldError("Quote number is required.")
      return
    }
    const lineItems: {
      description: string
      productId?: string
      quantity: number
      unitAmountCents: number
    }[] = []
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
      lineItems.push({
        description: line.description.trim(),
        ...(line.productId.trim() === "" ? {} : { productId: line.productId.trim() }),
        quantity,
        unitAmountCents,
      })
    }
    const discountValue =
      discountType === "none" ? 0 : Math.round(Number.parseFloat(discountInput || "0") * 100)
    if (!Number.isInteger(discountValue) || discountValue < 0) {
      setFieldError("Discount must be zero or more.")
      return
    }
    const taxRateBps = Math.round(Number.parseFloat(taxRateInput || "0") * 100)
    if (!Number.isInteger(taxRateBps) || taxRateBps < 0) {
      setFieldError("Tax rate must be zero or more.")
      return
    }
    setFieldError(null)
    setSaving(true)
    try {
      const quote = await apiFetch<QuoteDetail>("/api/v1/quotes", {
        method: "POST",
        body: {
          number: number.trim(),
          ...(currency.trim() === "" ? {} : { currency: currency.trim().toUpperCase() }),
          ...(expiresAt.trim() === "" ? {} : { expiresAt: expiresAt.trim() }),
          discountType,
          discountValue,
          taxRateBps,
          ...(terms.trim() === "" ? {} : { terms: terms.trim() }),
          ...(notes.trim() === "" ? {} : { notes: notes.trim() }),
          lineItems,
        },
      })
      toast({ title: "Quote created", description: `${number.trim()} was added.` })
      router.push(`/app/quotes/${quote.id}`)
    } catch (err) {
      setFieldError(err instanceof ApiError ? err.message : "Could not create the quote.")
      setSaving(false)
    }
  }

  return (
    <FormPage>
      <PageHeader
        back={{ href: "/app/quotes", label: "Quotes" }}
        title="New quote"
        description="Line items, discount and tax. Totals are calculated by the server when you save."
      />
      <form onSubmit={submit}>
        <FormCard>
          <FormSection title="Details" description="The number your customer will see.">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Quote number" htmlFor="quote-number" required error={fieldError}>
                <TextField
                  id="quote-number"
                  value={number}
                  onChange={(e) => setNumber(e.currentTarget.value)}
                  placeholder="Q-001"
                  required
                  invalid={fieldError !== null && number.trim() === ""}
                />
              </Field>
              <Field label="Currency" htmlFor="quote-currency">
                <TextField
                  id="quote-currency"
                  value={currency}
                  onChange={(e) => setCurrency(e.currentTarget.value)}
                  placeholder="USD"
                  maxLength={3}
                />
              </Field>
            </div>
            <Field label="Expires" htmlFor="quote-expires-at">
              <TextField
                id="quote-expires-at"
                type="date"
                value={expiresAt}
                onChange={(e) => setExpiresAt(e.currentTarget.value)}
              />
            </Field>
          </FormSection>
          <FormSection
            title="Line items"
            description="What you are quoting. Empty rows are skipped."
          >
            <LineItemsEditor
              lines={lines}
              setLine={setLine}
              onAdd={() => setLines((prev) => [...prev, { ...EMPTY_LINE }])}
              onRemove={(index) => setLines((prev) => prev.filter((_, i) => i !== index))}
            />
          </FormSection>
          <FormSection title="Discount & tax" description="Applied on top of the line items.">
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Discount type" htmlFor="quote-discount-type">
                <Select
                  id="quote-discount-type"
                  value={discountType}
                  onChange={(e) => setDiscountType(e.currentTarget.value)}
                  options={DISCOUNT_OPTIONS}
                />
              </Field>
              <Field
                label={discountType === "fixed" ? "Discount amount" : "Discount %"}
                htmlFor="quote-discount-value"
              >
                <TextField
                  id="quote-discount-value"
                  value={discountInput}
                  onChange={(e) => setDiscountInput(e.currentTarget.value)}
                  placeholder="0"
                  inputMode="decimal"
                  disabled={discountType === "none"}
                />
              </Field>
              <Field label="Tax rate %" htmlFor="quote-tax-rate">
                <TextField
                  id="quote-tax-rate"
                  value={taxRateInput}
                  onChange={(e) => setTaxRateInput(e.currentTarget.value)}
                  placeholder="0"
                  inputMode="decimal"
                />
              </Field>
            </div>
          </FormSection>
          <FormSection
            title="Terms & notes"
            description="Terms print on the quote; notes stay internal."
          >
            <Field label="Terms" htmlFor="quote-terms">
              <TextArea
                id="quote-terms"
                value={terms}
                onChange={(e) => setTerms(e.currentTarget.value)}
                placeholder="Payment terms, validity…"
              />
            </Field>
            <Field label="Notes" htmlFor="quote-notes">
              <TextArea
                id="quote-notes"
                value={notes}
                onChange={(e) => setNotes(e.currentTarget.value)}
                placeholder="Internal notes…"
              />
            </Field>
          </FormSection>
        </FormCard>
        <FormActions>
          <Button type="button" variant="ghost" onClick={() => router.push("/app/quotes")}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Create quote"}
          </Button>
        </FormActions>
      </form>
    </FormPage>
  )
}

export default function NewQuotePage() {
  return (
    <RequireWorkspaceAccess action="create" title="New quote" eyebrow="Quotes">
      <NewQuoteForm />
    </RequireWorkspaceAccess>
  )
}
