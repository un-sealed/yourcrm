"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import {
  Button,
  Combobox,
  Field,
  Select,
  TextArea,
  TextField,
  toast,
  type ComboboxOption,
} from "@unsealed-crm/ui"
import { useUnsavedGuard } from "@/components/use-unsaved-guard"
import { FormActions, FormCard, FormPage, FormSection, PageHeader } from "@/components/page"
import { ApiError, apiFetchRaw } from "@/lib/api-client"
import {
  SUPPORT_TICKET_CHANNEL_OPTIONS,
  SUPPORT_TICKET_PRIORITY_OPTIONS,
  type SupportTicket,
} from "../types"
import { RequireWorkspaceAccess } from "@/components/access-gate"

/** Minimal shape this page needs from `GET /api/v1/people` — no coupling to the people module's own types. */
type RequesterOption = { id: string; firstName: string; lastName: string | null }

function requesterLabel(person: RequesterOption): string {
  return [person.firstName, person.lastName]
    .filter((part) => part !== null && part !== "")
    .join(" ")
}

/** Create-ticket form: the request and who raised it first, then triage and context. */
function NewTicketForm() {
  const router = useRouter()
  const [subject, setSubject] = useState("")
  const [description, setDescription] = useState("")
  const [priority, setPriority] = useState<string>("normal")
  const [channel, setChannel] = useState<string>("manual")
  const [requesterId, setRequesterId] = useState<string | null>(null)
  const [requesterSearch, setRequesterSearch] = useState("")
  const [requesterOptions, setRequesterOptions] = useState<ComboboxOption[]>([])
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const dirty = subject !== "" || description !== "" || requesterId !== null
  useUnsavedGuard(dirty && !saving)

  useEffect(() => {
    let cancelled = false
    const qs = new URLSearchParams({ limit: "10" })
    if (requesterSearch.trim() !== "") qs.set("query", requesterSearch.trim())
    void apiFetchRaw<{ data: RequesterOption[] }>(`/api/v1/people?${qs.toString()}`)
      .then((res) => {
        if (cancelled) return
        setRequesterOptions(res.data.map((p) => ({ value: p.id, label: requesterLabel(p) })))
      })
      .catch(() => {
        if (!cancelled) setRequesterOptions([])
      })
    return () => {
      cancelled = true
    }
  }, [requesterSearch])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (subject.trim() === "") {
      setFieldError("Subject is required.")
      return
    }
    if (requesterId === null) {
      setFieldError("A requester is required.")
      return
    }
    setFieldError(null)
    setSaving(true)
    try {
      const ticket = await apiFetchRaw<{ data: SupportTicket }>("/api/v1/tickets", {
        method: "POST",
        body: {
          subject: subject.trim(),
          requesterId,
          priority,
          channel,
          ...(description.trim() === "" ? {} : { description: description.trim() }),
        },
      })
      toast({ title: "Ticket created", description: subject.trim() })
      router.push(`/app/tickets/${ticket.data.id}`)
    } catch (err) {
      setFieldError(err instanceof ApiError ? err.message : "Could not create the ticket.")
      setSaving(false)
    }
  }

  return (
    <FormPage>
      <PageHeader
        back={{ href: "/app/tickets", label: "Tickets" }}
        title="New ticket"
        description="Log a customer request. A subject and a requester are required."
      />
      <form onSubmit={submit}>
        <FormCard>
          <FormSection title="Request" description="What the customer needs and who asked.">
            <Field label="Subject" htmlFor="ticket-subject" required error={fieldError}>
              <TextField
                id="ticket-subject"
                value={subject}
                onChange={(e) => setSubject(e.currentTarget.value)}
                placeholder="Cannot log in"
                required
                invalid={fieldError !== null && subject.trim() === ""}
              />
            </Field>
            <Field label="Requester" htmlFor="ticket-requester" required>
              <Combobox
                inputId="ticket-requester"
                value={requesterId}
                onValueChange={setRequesterId}
                search={requesterSearch}
                onSearchChange={setRequesterSearch}
                options={requesterOptions}
                placeholder="Search people…"
                emptyLabel="No people found."
              />
            </Field>
          </FormSection>
          <FormSection title="Triage" description="How urgent it is and where it came in.">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Priority" htmlFor="ticket-priority">
                <Select
                  id="ticket-priority"
                  value={priority}
                  onChange={(e) => setPriority(e.currentTarget.value)}
                  options={SUPPORT_TICKET_PRIORITY_OPTIONS}
                />
              </Field>
              <Field label="Channel" htmlFor="ticket-channel">
                <Select
                  id="ticket-channel"
                  value={channel}
                  onChange={(e) => setChannel(e.currentTarget.value)}
                  options={SUPPORT_TICKET_CHANNEL_OPTIONS}
                />
              </Field>
            </div>
          </FormSection>
          <FormSection title="Details" description="Steps, context or error messages. Optional.">
            <Field label="Description" htmlFor="ticket-description">
              <TextArea
                id="ticket-description"
                value={description}
                onChange={(e) => setDescription(e.currentTarget.value)}
                placeholder="What's going on?"
              />
            </Field>
          </FormSection>
        </FormCard>
        <FormActions>
          <Button type="button" variant="ghost" onClick={() => router.push("/app/tickets")}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Create ticket"}
          </Button>
        </FormActions>
      </form>
    </FormPage>
  )
}

export default function NewTicketPage() {
  return (
    <RequireWorkspaceAccess action="create" title="New ticket" eyebrow="Service">
      <NewTicketForm />
    </RequireWorkspaceAccess>
  )
}
