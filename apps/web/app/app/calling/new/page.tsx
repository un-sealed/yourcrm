"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Button, Checkbox, Field, Select, TextArea, TextField, toast } from "@unsealed-crm/ui"
import { useUnsavedGuard } from "@/components/use-unsaved-guard"
import { FormActions, FormCard, FormPage, FormSection, PageHeader } from "@/components/page"
import { ApiError, apiFetch } from "@/lib/api-client"
import { CALL_STATUS_LABELS, type CallRecord } from "../types"
import { RequireWorkspaceAccess } from "@/components/access-gate"

const DIRECTION_OPTIONS = [
  { value: "outbound", label: "Outbound" },
  { value: "inbound", label: "Inbound" },
]

const STATUS_OPTIONS = Object.entries(CALL_STATUS_LABELS).map(([value, label]) => ({
  value,
  label,
}))

/** Manual call log: a rep records a call made outside the system. No provider connection needed. */
function NewCallForm() {
  const router = useRouter()
  const [direction, setDirection] = useState("outbound")
  const [status, setStatus] = useState("completed")
  const [fromNumber, setFromNumber] = useState("")
  const [toNumber, setToNumber] = useState("")
  const [durationSeconds, setDurationSeconds] = useState("")
  const [disposition, setDisposition] = useState("")
  const [notes, setNotes] = useState("")
  const [recordingConsent, setRecordingConsent] = useState(false)
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const dirty =
    fromNumber !== "" ||
    toNumber !== "" ||
    disposition !== "" ||
    notes !== "" ||
    durationSeconds !== ""
  useUnsavedGuard(dirty && !saving)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (fromNumber.trim() === "" || toNumber.trim() === "") {
      setFieldError("From and to numbers are required.")
      return
    }
    setFieldError(null)
    setSaving(true)
    try {
      const call = await apiFetch<CallRecord>("/api/v1/calling/log", {
        method: "POST",
        body: {
          direction,
          status,
          fromNumber: fromNumber.trim(),
          toNumber: toNumber.trim(),
          ...(durationSeconds.trim() === "" ? {} : { durationSeconds: Number(durationSeconds) }),
          ...(disposition.trim() === "" ? {} : { disposition: disposition.trim() }),
          ...(notes.trim() === "" ? {} : { notes: notes.trim() }),
          recordingConsent,
        },
      })
      toast({ title: "Call logged" })
      router.push(`/app/calling/${call.id}`)
    } catch (err) {
      setFieldError(err instanceof ApiError ? err.message : "Could not log this call.")
      setSaving(false)
    }
  }

  return (
    <FormPage>
      <PageHeader
        back={{ href: "/app/calling", label: "Calling" }}
        title="Log a call"
        description="Record a call made outside the system. No calling provider needed."
      />
      <form onSubmit={submit}>
        <FormCard>
          <FormSection title="Call" description="Which way it went and how it ended.">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Direction" htmlFor="direction" required>
                <Select
                  id="direction"
                  value={direction}
                  onChange={(e) => setDirection(e.currentTarget.value)}
                  options={DIRECTION_OPTIONS}
                />
              </Field>
              <Field label="Outcome" htmlFor="status" required>
                <Select
                  id="status"
                  value={status}
                  onChange={(e) => setStatus(e.currentTarget.value)}
                  options={STATUS_OPTIONS}
                />
              </Field>
            </div>
          </FormSection>
          <FormSection title="Numbers" description="Both ends of the line, and how long it lasted.">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="From number" htmlFor="from-number" required error={fieldError}>
                <TextField
                  id="from-number"
                  type="tel"
                  value={fromNumber}
                  onChange={(e) => setFromNumber(e.currentTarget.value)}
                  placeholder="+1 415 555 0100"
                  required
                  invalid={fieldError !== null && fromNumber.trim() === ""}
                />
              </Field>
              <Field label="To number" htmlFor="to-number" required>
                <TextField
                  id="to-number"
                  type="tel"
                  value={toNumber}
                  onChange={(e) => setToNumber(e.currentTarget.value)}
                  placeholder="+1 415 555 0199"
                  required
                  invalid={fieldError !== null && toNumber.trim() === ""}
                />
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Duration (seconds)" htmlFor="duration">
                <TextField
                  id="duration"
                  type="number"
                  min={0}
                  value={durationSeconds}
                  onChange={(e) => setDurationSeconds(e.currentTarget.value)}
                  placeholder="180"
                />
              </Field>
            </div>
          </FormSection>
          <FormSection
            title="Outcome notes"
            description="What was agreed, and recording consent. Optional."
          >
            <Field label="Disposition" htmlFor="disposition">
              <TextField
                id="disposition"
                value={disposition}
                onChange={(e) => setDisposition(e.currentTarget.value)}
                placeholder="Interested, follow up next week"
              />
            </Field>
            <Field label="Notes" htmlFor="notes">
              <TextArea
                id="notes"
                value={notes}
                onChange={(e) => setNotes(e.currentTarget.value)}
                placeholder="What happened on this call…"
              />
            </Field>
            <label className="flex items-center gap-3 rounded-[16px] bg-surface-2 p-3 text-sm font-medium text-ink-primary">
              <Checkbox
                checked={recordingConsent}
                onChange={(e) => setRecordingConsent(e.currentTarget.checked)}
              />
              This call was recorded with consent
            </label>
          </FormSection>
        </FormCard>
        <FormActions>
          <Button type="button" variant="ghost" onClick={() => router.push("/app/calling")}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Log call"}
          </Button>
        </FormActions>
      </form>
    </FormPage>
  )
}

export default function NewCallPage() {
  return (
    <RequireWorkspaceAccess action="create" title="Log a call" eyebrow="Engage">
      <NewCallForm />
    </RequireWorkspaceAccess>
  )
}
