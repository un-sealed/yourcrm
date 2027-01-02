"use client"

import { useCallback, useEffect, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import { Button, ConfirmDialog, ErrorState, RecordHeader, toast } from "@unsealed-crm/ui"
import { ApiError, apiFetch } from "@/lib/api-client"
import { fieldErrorOf } from "@/lib/field-errors"
import { countConditions } from "@/lib/filter-count"
import {
  BackLink,
  Card,
  CardHeader,
  DetailGrid,
  FormActions,
  FormCard,
  PAGE_ICONS,
  PropertyList,
  QuickAction,
  RecordHero,
} from "@/components/page"
import { DetailPageSkeleton, MARKETING_ICONS } from "../../_components/marketing-ui"
import {
  MarketingSegmentBuilder,
  type MarketingSegmentDraft,
  segmentDraftToBody,
} from "../../segment-builder"
import type { MarketingSegment } from "../../types"
import { useWorkspaceAccess } from "@/lib/use-me"

function toDraft(segment: MarketingSegment): MarketingSegmentDraft {
  return { name: segment.name, description: segment.description ?? "", filter: segment.filter }
}

/** Segment detail: audience builder (edit in place), live preview, delete. */
export default function MarketingSegmentDetailPage() {
  const access = useWorkspaceAccess()
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const id = params.id
  const [segment, setSegment] = useState<MarketingSegment | null>(null)
  const [draft, setDraft] = useState<MarketingSegmentDraft | null>(null)
  const [previewCount, setPreviewCount] = useState<number | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [nameError, setNameError] = useState<string | undefined>()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await apiFetch<MarketingSegment>(`/api/v1/marketing/segments/${id}`)
      setSegment(data)
      setDraft(toDraft(data))
      setPreviewCount(data.memberCount)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load this segment.")
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  const preview = async () => {
    setPreviewing(true)
    try {
      const result = await apiFetch<{ count: number }>(`/api/v1/marketing/segments/${id}/preview`, {
        method: "POST",
      })
      setPreviewCount(result.count)
    } catch (err) {
      toast({
        title: "Preview failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setPreviewing(false)
    }
  }

  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!draft) return
    setSaving(true)
    setNameError(undefined)
    try {
      const updated = await apiFetch<MarketingSegment>(`/api/v1/marketing/segments/${id}`, {
        method: "PATCH",
        body: segmentDraftToBody(draft),
      })
      setSegment(updated)
      setDraft(toDraft(updated))
      toast({ title: "Segment updated" })
    } catch (err) {
      const taken = fieldErrorOf(err, "name")
      setNameError(taken)
      if (taken !== undefined) return
      toast({
        title: "Update failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    try {
      await apiFetch(`/api/v1/marketing/segments/${id}`, { method: "DELETE" })
      toast({ title: "Segment deleted", description: "It can be restored from trash." })
      router.push("/app/marketing/segments")
    } catch (err) {
      toast({
        title: "Delete failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    }
  }

  if (loading) {
    return <DetailPageSkeleton label="Loading segment" />
  }

  if (error !== null || segment === null || draft === null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        <BackLink href="/app/marketing/segments" label="Segments" className="mb-4" />
        <Card>
          <ErrorState
            message={error ?? "This segment does not exist."}
            onRetry={() => void load()}
          />
        </Card>
      </div>
    )
  }

  const conditions = countConditions(draft.filter)

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/marketing/segments" label="Segments" className="mb-4" />

      <RecordHero
        name={segment.name}
        actions={
          <>
            {access.can("create") ? (
              <QuickAction
                label="Campaign"
                icon={MARKETING_ICONS.campaign}
                href="/app/marketing/campaigns/new"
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
          title={segment.name}
          subtitle={
            segment.lastEvaluatedAt === null
              ? "Never evaluated"
              : `Last evaluated ${new Date(segment.lastEvaluatedAt).toLocaleString()}`
          }
        />
        {segment.description ? (
          <p className="mt-3 max-w-2xl text-sm text-ink-secondary">{segment.description}</p>
        ) : null}
      </RecordHero>

      <DetailGrid
        main={
          <form onSubmit={save}>
            <FormCard>
              <MarketingSegmentBuilder
                value={draft}
                onChange={setDraft}
                onPreview={() => void preview()}
                previewCount={previewCount}
                previewing={previewing}
                nameError={nameError}
              />
            </FormCard>
            {access.can("update") ? (
              <FormActions>
                <Button type="button" variant="ghost" onClick={() => setDraft(toDraft(segment))}>
                  Reset
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving ? "Saving…" : "Save changes"}
                </Button>
              </FormActions>
            ) : null}
          </form>
        }
        side={
          <>
            <section
              aria-labelledby="audience-size-title"
              className="flex min-h-[156px] flex-col justify-between rounded-card bg-volt p-5 text-volt-ink shadow-card md:p-6"
            >
              <p id="audience-size-title" className="text-[14px] font-medium">
                Audience size
              </p>
              <div>
                <p className="mt-4 text-[44px] font-light leading-none tracking-[-0.035em]">
                  {previewCount === null ? "—" : previewCount.toLocaleString()}
                </p>
                <p className="mt-3 text-[12px] text-volt-ink opacity-70">
                  {previewCount === null
                    ? "Not evaluated yet — run a preview count."
                    : previewCount === 1
                      ? "person matches right now"
                      : "people match right now"}
                </p>
              </div>
            </section>
            <Card aria-labelledby="segment-about-title">
              <CardHeader id="segment-about-title" title="About" />
              <PropertyList
                items={[
                  {
                    label: "Conditions",
                    value: <span className="tabular-nums">{conditions}</span>,
                  },
                  {
                    label: "Last evaluated",
                    value:
                      segment.lastEvaluatedAt === null
                        ? "Never"
                        : new Date(segment.lastEvaluatedAt).toLocaleString(),
                  },
                  { label: "Created", value: new Date(segment.createdAt).toLocaleDateString() },
                  {
                    label: "Last updated",
                    value: new Date(segment.updatedAt).toLocaleDateString(),
                  },
                ]}
              />
            </Card>
          </>
        }
      />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${segment.name}?`}
        description="Campaigns already targeting this segment are unaffected; new campaigns cannot pick it."
        confirmLabel="Delete"
        danger
        onConfirm={() => void remove()}
      />
    </div>
  )
}
