"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Button, Field, Select, TextArea, TextField, toast } from "@unsealed-crm/ui"
import { useUnsavedGuard } from "@/components/use-unsaved-guard"
import { FormActions, FormCard, FormPage, FormSection, PageHeader } from "@/components/page"
import { RequireWorkspaceAccess } from "@/components/access-gate"
import { ApiError, apiFetch } from "@/lib/api-client"
import type { Activity } from "../_components/types"

const TYPE_OPTIONS = [
  { value: "note", label: "Note" },
  { value: "call", label: "Call" },
  { value: "meeting", label: "Meeting" },
  { value: "email", label: "Email" },
]

export default function NewActivityPage() {
  return (
    <RequireWorkspaceAccess action="create" title="New activity" eyebrow="Activities">
      <NewActivityForm />
    </RequireWorkspaceAccess>
  )
}

/** Create-activity form: required fields first, linked record last. */
function NewActivityForm() {
  const router = useRouter()
  const [title, setTitle] = useState("")
  const [type, setType] = useState("note")
  const [subjectType, setSubjectType] = useState("")
  const [subjectId, setSubjectId] = useState("")
  const [body, setBody] = useState("")
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const dirty = title !== "" || body !== "" || subjectId !== ""
  useUnsavedGuard(dirty && !saving)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (title.trim() === "") {
      setFieldError("Title is required.")
      return
    }
    setFieldError(null)
    setSaving(true)
    try {
      const activity = await apiFetch<Activity>("/api/v1/activities", {
        method: "POST",
        body: {
          title: title.trim(),
          type,
          ...(subjectType === "" ? {} : { subjectType }),
          ...(subjectId.trim() === "" ? {} : { subjectId: subjectId.trim() }),
          ...(body.trim() === "" ? {} : { body: body.trim() }),
        },
      })
      toast({ title: "Activity created", description: `${title.trim()} was added.` })
      router.push(`/app/activities/${activity.id}`)
    } catch (err) {
      setFieldError(err instanceof ApiError ? err.message : "Could not create the activity.")
      setSaving(false)
    }
  }

  return (
    <FormPage>
      <PageHeader
        back={{ href: "/app/activities", label: "Activities" }}
        title="New activity"
        description="Log a note, call, meeting or email. Only a title is required."
      />
      <form onSubmit={submit}>
        <FormCard>
          <FormSection
            title="Activity"
            description="What happened and what kind of touchpoint it was."
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Title" htmlFor="title" required error={fieldError}>
                <TextField
                  id="title"
                  value={title}
                  onChange={(e) => setTitle(e.currentTarget.value)}
                  placeholder="Call with Ada"
                  required
                  invalid={fieldError !== null && title.trim() === ""}
                />
              </Field>
              <Field label="Type" htmlFor="type">
                <Select
                  id="type"
                  value={type}
                  onChange={(e) => setType(e.currentTarget.value)}
                  options={TYPE_OPTIONS}
                />
              </Field>
            </div>
          </FormSection>
          <FormSection title="Notes" description="Context worth remembering. Optional.">
            <Field label="Notes" htmlFor="body">
              <TextArea
                id="body"
                value={body}
                onChange={(e) => setBody(e.currentTarget.value)}
                placeholder="What happened, what is next…"
              />
            </Field>
          </FormSection>
          <FormSection
            title="Linked record"
            description="Attach this activity to a record's timeline. Optional."
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Linked record type" htmlFor="subject-type">
                <Select
                  id="subject-type"
                  value={subjectType}
                  onChange={(e) => setSubjectType(e.currentTarget.value)}
                  options={[
                    { value: "", label: "None" },
                    { value: "person", label: "Person" },
                    { value: "company", label: "Company" },
                    { value: "deal", label: "Deal" },
                    { value: "lead", label: "Lead" },
                  ]}
                />
              </Field>
              <Field label="Linked record ID" htmlFor="subject-id">
                <TextField
                  id="subject-id"
                  value={subjectId}
                  onChange={(e) => setSubjectId(e.currentTarget.value)}
                  placeholder="Record id to attach this activity to"
                />
              </Field>
            </div>
          </FormSection>
        </FormCard>
        <FormActions>
          <Button type="button" variant="ghost" onClick={() => router.push("/app/activities")}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Create activity"}
          </Button>
        </FormActions>
      </form>
    </FormPage>
  )
}
