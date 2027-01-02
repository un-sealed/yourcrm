"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Button, toast } from "@unsealed-crm/ui"
import { useUnsavedGuard } from "@/components/use-unsaved-guard"
import { FormActions, FormCard, FormPage, PageHeader } from "@/components/page"
import { ApiError, apiFetch } from "@/lib/api-client"
import { fieldErrorOf } from "@/lib/field-errors"
import {
  MarketingSegmentBuilder,
  emptySegmentDraft,
  segmentDraftToBody,
  type MarketingSegmentDraft,
} from "../../segment-builder"
import type { MarketingSegment } from "../../types"
import { RequireWorkspaceAccess } from "@/components/access-gate"

/** Create a segment: name first, filter builder with a live preview. */
function NewMarketingSegmentForm() {
  const router = useRouter()
  const [draft, setDraft] = useState<MarketingSegmentDraft>(() => emptySegmentDraft())
  const [previewCount, setPreviewCount] = useState<number | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [nameError, setNameError] = useState<string | undefined>()
  const [saving, setSaving] = useState(false)

  const dirty = draft.name !== "" || draft.filter.children.length > 0
  useUnsavedGuard(dirty && !saving)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (draft.name.trim() === "") {
      setError("A segment name is required.")
      return
    }
    setError(null)
    setNameError(undefined)
    setSaving(true)
    try {
      const segment = await apiFetch<MarketingSegment>("/api/v1/marketing/segments", {
        method: "POST",
        body: segmentDraftToBody(draft),
      })
      toast({ title: "Segment created", description: `${draft.name.trim()} is ready to target.` })
      router.push(`/app/marketing/segments/${segment.id}`)
    } catch (err) {
      setSaving(false)
      const taken = fieldErrorOf(err, "name")
      setNameError(taken)
      if (taken !== undefined) return
      setError(err instanceof ApiError ? err.message : "Could not create the segment.")
    }
  }

  // Preview requires a saved segment id (the API evaluates a saved
  // definition); before the first save, this is a client-side reminder
  // rather than a live count.
  const preview = () => {
    setPreviewing(true)
    setTimeout(() => {
      setPreviewCount(null)
      setPreviewing(false)
      toast({
        title: "Save to preview",
        description: "Create the segment first, then preview counts from its detail page.",
      })
    }, 0)
  }

  return (
    <FormPage>
      <PageHeader
        back={{ href: "/app/marketing/segments", label: "Segments" }}
        title="New segment"
        description="Name the audience, then describe who belongs in it with filter conditions."
      />
      <form onSubmit={submit}>
        <FormCard>
          <MarketingSegmentBuilder
            value={draft}
            onChange={setDraft}
            onPreview={preview}
            previewCount={previewCount}
            previewing={previewing}
            nameError={nameError}
          />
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
          <Button
            type="button"
            variant="ghost"
            onClick={() => router.push("/app/marketing/segments")}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Create segment"}
          </Button>
        </FormActions>
      </form>
    </FormPage>
  )
}

export default function NewMarketingSegmentPage() {
  return (
    <RequireWorkspaceAccess action="create" title="New segment" eyebrow="Engage">
      <NewMarketingSegmentForm />
    </RequireWorkspaceAccess>
  )
}
