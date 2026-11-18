"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Button, Field, Select, TextArea, TextField, toast } from "@unsealed-crm/ui"
import { useUnsavedGuard } from "@/components/use-unsaved-guard"
import { FormActions, FormCard, FormPage, FormSection, PageHeader } from "@/components/page"
import { RequireWorkspaceAccess } from "@/components/access-gate"
import { ApiError, apiFetch } from "@/lib/api-client"
import type { Person } from "../types"

const CHANNEL_OPTIONS = [
  { value: "", label: "None" },
  { value: "email", label: "Email" },
  { value: "phone", label: "Phone" },
  { value: "sms", label: "SMS" },
  { value: "whatsapp", label: "WhatsApp" },
]

export default function NewPersonPage() {
  return (
    <RequireWorkspaceAccess action="create" title="New person" eyebrow="People">
      <NewPersonForm />
    </RequireWorkspaceAccess>
  )
}

/** Create-person form: required fields first, advanced fields collapsible. */
function NewPersonForm() {
  const router = useRouter()
  const [firstName, setFirstName] = useState("")
  const [lastName, setLastName] = useState("")
  const [title, setTitle] = useState("")
  const [email, setEmail] = useState("")
  const [phone, setPhone] = useState("")
  const [channel, setChannel] = useState("")
  const [notes, setNotes] = useState("")
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const dirty =
    firstName !== "" ||
    lastName !== "" ||
    title !== "" ||
    email !== "" ||
    phone !== "" ||
    notes !== ""
  useUnsavedGuard(dirty && !saving)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (firstName.trim() === "") {
      setFieldError("First name is required.")
      return
    }
    setFieldError(null)
    setSaving(true)
    try {
      const person = await apiFetch<Person>("/api/v1/people", {
        method: "POST",
        body: {
          firstName: firstName.trim(),
          ...(lastName.trim() === "" ? {} : { lastName: lastName.trim() }),
          ...(title.trim() === "" ? {} : { title: title.trim() }),
          ...(channel === "" ? {} : { preferredChannel: channel }),
          ...(notes.trim() === "" ? {} : { notes: notes.trim() }),
          ...(email.trim() === "" ? {} : { emails: [{ email: email.trim(), isPrimary: true }] }),
          ...(phone.trim() === "" ? {} : { phones: [{ phone: phone.trim(), isPrimary: true }] }),
        },
      })
      toast({ title: "Person created", description: `${firstName.trim()} was added.` })
      router.push(`/app/people/${person.id}`)
    } catch (err) {
      setFieldError(err instanceof ApiError ? err.message : "Could not create the person.")
      setSaving(false)
    }
  }

  return (
    <FormPage>
      <PageHeader
        back={{ href: "/app/people", label: "People" }}
        title="New person"
        description="Add someone you sell to or work with. Only a first name is required."
      />
      <form onSubmit={submit}>
        <FormCard>
          <FormSection title="Identity" description="How this person shows up across Unsealed CRM.">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="First name" htmlFor="first-name" required error={fieldError}>
                <TextField
                  id="first-name"
                  value={firstName}
                  onChange={(e) => setFirstName(e.currentTarget.value)}
                  placeholder="Ada"
                  required
                  invalid={fieldError !== null && firstName.trim() === ""}
                />
              </Field>
              <Field label="Last name" htmlFor="last-name">
                <TextField
                  id="last-name"
                  value={lastName}
                  onChange={(e) => setLastName(e.currentTarget.value)}
                  placeholder="Lovelace"
                />
              </Field>
            </div>
            <Field label="Job title" htmlFor="title">
              <TextField
                id="title"
                value={title}
                onChange={(e) => setTitle(e.currentTarget.value)}
                placeholder="Engineer"
              />
            </Field>
          </FormSection>
          <FormSection title="Contact" description="The primary way to reach them.">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Email" htmlFor="email">
                <TextField
                  id="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.currentTarget.value)}
                  placeholder="ada@example.com"
                />
              </Field>
              <Field label="Phone" htmlFor="phone">
                <TextField
                  id="phone"
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.currentTarget.value)}
                  placeholder="+1 555 0100"
                />
              </Field>
            </div>
            <Field label="Preferred channel" htmlFor="channel">
              <Select
                id="channel"
                value={channel}
                onChange={(e) => setChannel(e.currentTarget.value)}
                options={CHANNEL_OPTIONS}
              />
            </Field>
          </FormSection>
          <FormSection title="Notes" description="Anything worth remembering. Optional.">
            <Field label="Notes" htmlFor="notes">
              <TextArea
                id="notes"
                value={notes}
                onChange={(e) => setNotes(e.currentTarget.value)}
                placeholder="Context worth remembering…"
              />
            </Field>
          </FormSection>
        </FormCard>
        <FormActions>
          <Button type="button" variant="ghost" onClick={() => router.push("/app/people")}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Create person"}
          </Button>
        </FormActions>
      </form>
    </FormPage>
  )
}
