"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Button, Checkbox, Field, TextArea, TextField } from "@unsealed-crm/ui"
import { ApiError, apiFetch } from "@/lib/api-client"
import { FormActions, FormCard, FormPage, FormSection, PageHeader } from "@/components/page"
import type { Sequence } from "../types"
import { RequireWorkspaceAccess } from "@/components/access-gate"

/**
 * Create a sequence. It is always saved as a DRAFT: steps come next, and
 * activating it is a separate, separately-permissioned act (`send_external`)
 * on the detail page — nobody should be able to start emailing prospects
 * with the same click that names the sequence.
 */
function NewSequenceForm() {
  const router = useRouter()
  const [name, setName] = useState("")
  const [nameTouched, setNameTouched] = useState(false)
  const [description, setDescription] = useState("")
  const [exitOnReply, setExitOnReply] = useState(true)
  const [exitOnBounce, setExitOnBounce] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  // Guard against losing a half-written sequence on navigation.
  useEffect(() => {
    if (name === "" && description === "") return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ""
    }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [name, description])

  const save = async () => {
    setSaving(true)
    setError(null)
    try {
      const created = await apiFetch<Sequence>("/api/v1/sequences", {
        method: "POST",
        body: {
          name: name.trim(),
          description: description.trim() === "" ? null : description.trim(),
          exitOnReply,
          exitOnBounce,
        },
      })
      router.push(`/app/sequences/${created.id}`)
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.code === "FORBIDDEN"
            ? "You do not have permission to create sequences."
            : err.message
          : "Could not save that sequence.",
      )
      setSaving(false)
    }
  }

  return (
    <FormPage>
      <PageHeader
        back={{ href: "/app/sequences", label: "Sequences" }}
        title="New sequence"
        description="Saved as a draft — add the steps, then activate it when you are happy."
      />

      <div>
        <FormCard>
          <FormSection title="Sequence" description="What it is called and who it is for.">
            <Field label="Name" htmlFor="sequence-name" required>
              <TextField
                id="sequence-name"
                value={name}
                disabled={saving}
                invalid={nameTouched && name.trim() === ""}
                onBlur={() => setNameTouched(true)}
                placeholder="Outbound — Q2 founders"
                onChange={(e) => setName(e.currentTarget.value)}
              />
            </Field>
            <Field
              label="Description"
              htmlFor="sequence-description"
              hint="Who this is for, and what it is trying to achieve."
            >
              <TextArea
                id="sequence-description"
                value={description}
                rows={3}
                disabled={saving}
                onChange={(e) => setDescription(e.currentTarget.value)}
              />
            </Field>
          </FormSection>

          <FormSection
            title="Stop conditions"
            description="Unsubscribes and manual removals always stop a sequence. These two are the ones you can turn off — and you almost never should."
          >
            <fieldset className="flex flex-col gap-2">
              <legend className="sr-only">Stop conditions</legend>
              <label
                htmlFor="exit-on-reply"
                className="flex items-center gap-3 rounded-[16px] bg-surface-2 p-3 text-sm font-medium text-ink-primary"
              >
                <Checkbox
                  id="exit-on-reply"
                  checked={exitOnReply}
                  disabled={saving}
                  onChange={(e) => setExitOnReply(e.currentTarget.checked)}
                />
                Stop when the person replies
              </label>
              <label
                htmlFor="exit-on-bounce"
                className="flex items-center gap-3 rounded-[16px] bg-surface-2 p-3 text-sm font-medium text-ink-primary"
              >
                <Checkbox
                  id="exit-on-bounce"
                  checked={exitOnBounce}
                  disabled={saving}
                  onChange={(e) => setExitOnBounce(e.currentTarget.checked)}
                />
                Stop when their mailbox bounces
              </label>
            </fieldset>
          </FormSection>
        </FormCard>

        {error !== null ? (
          <p
            role="alert"
            className="mt-4 rounded-[16px] bg-bad-soft px-4 py-3 text-sm font-medium text-bad"
          >
            {error}
          </p>
        ) : null}

        <FormActions>
          <Button type="button" variant="ghost" onClick={() => router.push("/app/sequences")}>
            Cancel
          </Button>
          <Button disabled={saving || name.trim() === ""} onClick={() => void save()}>
            {saving ? "Saving…" : "Save sequence"}
          </Button>
        </FormActions>
      </div>
    </FormPage>
  )
}

export default function NewSequencePage() {
  return (
    <RequireWorkspaceAccess action="create" title="New sequence" eyebrow="Engage">
      <NewSequenceForm />
    </RequireWorkspaceAccess>
  )
}
