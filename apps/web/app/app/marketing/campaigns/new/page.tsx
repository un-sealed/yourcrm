"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Button, Field, Select, TextArea, TextField, toast } from "@unsealed-crm/ui"
import { useUnsavedGuard } from "@/components/use-unsaved-guard"
import { FormActions, FormCard, FormPage, FormSection, PageHeader } from "@/components/page"
import { ApiError, apiFetch, apiFetchRaw } from "@/lib/api-client"
import type { MarketingCampaign, MarketingSegmentsListResponse } from "../../types"
import { RequireWorkspaceAccess } from "@/components/access-gate"

/** Campaign composer: name/subject/body, target segment. Required fields first. */
function NewMarketingCampaignForm() {
  const router = useRouter()
  const [segments, setSegments] = useState<{ value: string; label: string }[]>([])
  const [segmentsError, setSegmentsError] = useState<string | null>(null)
  const [name, setName] = useState("")
  const [subject, setSubject] = useState("")
  const [segmentId, setSegmentId] = useState("")
  const [bodyText, setBodyText] = useState("")
  const [bodyHtml, setBodyHtml] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const dirty = name !== "" || subject !== "" || bodyText !== "" || bodyHtml !== ""
  useUnsavedGuard(dirty && !saving)

  useEffect(() => {
    apiFetchRaw<MarketingSegmentsListResponse>("/api/v1/marketing/segments?limit=200")
      .then((res) => setSegments(res.data.map((s) => ({ value: s.id, label: s.name }))))
      .catch((err: unknown) => {
        setSegmentsError(err instanceof ApiError ? err.message : "Could not load segments.")
      })
  }, [])

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (name.trim() === "" || subject.trim() === "" || segmentId === "") {
      setError("Name, subject and a target segment are required.")
      return
    }
    if (bodyText.trim() === "" && bodyHtml.trim() === "") {
      setError("A campaign needs a text or HTML body.")
      return
    }
    setError(null)
    setSaving(true)
    try {
      const campaign = await apiFetch<MarketingCampaign>("/api/v1/marketing/campaigns", {
        method: "POST",
        body: {
          name: name.trim(),
          subject: subject.trim(),
          segmentId,
          ...(bodyText.trim() === "" ? {} : { bodyText: bodyText.trim() }),
          ...(bodyHtml.trim() === "" ? {} : { bodyHtml: bodyHtml.trim() }),
        },
      })
      toast({ title: "Campaign created", description: `${name.trim()} is saved as a draft.` })
      router.push(`/app/marketing/campaigns/${campaign.id}`)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not create the campaign.")
      setSaving(false)
    }
  }

  return (
    <FormPage>
      <PageHeader
        back={{ href: "/app/marketing/campaigns", label: "Campaigns" }}
        title="New campaign"
        description="Write the email and pick who receives it. It is saved as a draft until you send."
      />
      <form onSubmit={submit}>
        <FormCard>
          <FormSection title="Campaign" description="How it appears in your list and in inboxes.">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Campaign name" htmlFor="campaign-name" required>
                <TextField
                  id="campaign-name"
                  value={name}
                  onChange={(event) => setName(event.currentTarget.value)}
                  placeholder="Spring announcement"
                  required
                />
              </Field>
              <Field label="Subject line" htmlFor="campaign-subject" required>
                <TextField
                  id="campaign-subject"
                  value={subject}
                  onChange={(event) => setSubject(event.currentTarget.value)}
                  placeholder="We have news…"
                  required
                />
              </Field>
            </div>
          </FormSection>

          <FormSection
            title="Recipients"
            description="Only people in the segment who consented and are subscribed are emailed."
          >
            <Field label="Target segment" htmlFor="campaign-segment" required error={segmentsError}>
              <Select
                id="campaign-segment"
                value={segmentId}
                onChange={(event) => setSegmentId(event.currentTarget.value)}
                options={[{ value: "", label: "Choose a segment…" }, ...segments]}
              />
            </Field>
            {segments.length === 0 && segmentsError === null ? (
              <p className="text-[13px] text-ink-muted">
                No segments yet —{" "}
                <Link
                  href="/app/marketing/segments/new"
                  className="font-semibold text-ink-primary underline-offset-2 hover:underline"
                >
                  create one first
                </Link>
                .
              </p>
            ) : null}
          </FormSection>

          <FormSection
            title="Content"
            description="A plain-text body is enough. Add HTML only if you need formatting."
          >
            <Field label="Body (plain text)" htmlFor="campaign-body-text">
              <TextArea
                id="campaign-body-text"
                value={bodyText}
                onChange={(event) => setBodyText(event.currentTarget.value)}
                placeholder="Hi {{firstName}}, …"
                rows={6}
              />
            </Field>
            <details className="group rounded-[16px] bg-surface-2 p-4">
              <summary className="cursor-pointer list-none text-sm font-semibold text-ink-primary [&::-webkit-details-marker]:hidden">
                <span className="inline-flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className="text-ink-muted transition-transform group-open:rotate-90"
                  >
                    ›
                  </span>
                  HTML body (advanced)
                </span>
              </summary>
              <div className="mt-3">
                <Field label="Body (HTML)" htmlFor="campaign-body-html">
                  <TextArea
                    id="campaign-body-html"
                    value={bodyHtml}
                    onChange={(event) => setBodyHtml(event.currentTarget.value)}
                    placeholder="<p>Hi {{firstName}}, …</p>"
                    rows={6}
                  />
                </Field>
              </div>
            </details>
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
          <Button
            type="button"
            variant="ghost"
            onClick={() => router.push("/app/marketing/campaigns")}
          >
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Create draft"}
          </Button>
        </FormActions>
      </form>
    </FormPage>
  )
}

export default function NewMarketingCampaignPage() {
  return (
    <RequireWorkspaceAccess action="create" title="New campaign" eyebrow="Engage">
      <NewMarketingCampaignForm />
    </RequireWorkspaceAccess>
  )
}
