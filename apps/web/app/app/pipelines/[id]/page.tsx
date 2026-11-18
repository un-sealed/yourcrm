"use client"

import { useCallback, useEffect, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import {
  Badge,
  Button,
  CloseGlyph,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  RecordHeader,
  Select,
  Skeleton,
  Tabs,
  TextArea,
  TextField,
  Timeline,
  cn,
  toast,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch } from "@/lib/api-client"
import { useWorkspaceAccess } from "@/lib/use-me"
import {
  BackLink,
  Card,
  CardHeader,
  DetailGrid,
  Icon,
  PAGE_ICONS,
  PropertyList,
  QuickAction,
  RecordHero,
} from "@/components/page"
import type { PipelineDetail, PipelineStage } from "../page"

const STATUS_OPTIONS = [
  { value: "active", label: "Active" },
  { value: "archived", label: "Archived" },
]

function stageLabel(stage: PipelineStage): string {
  if (stage.isWon) return "Won"
  if (stage.isLost) return "Lost"
  return `${stage.probability}%`
}

/** Pipeline detail: hero, stages with drag-to-reorder in the main card, edit + facts aside. */
export default function PipelineDetailPage() {
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const id = params.id
  const [pipeline, setPipeline] = useState<PipelineDetail | null>(null)
  const [tab, setTab] = useState("overview")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [name, setName] = useState("")
  const [status, setStatus] = useState("active")
  const [description, setDescription] = useState("")
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [newStage, setNewStage] = useState("")
  const [dragId, setDragId] = useState<string | null>(null)
  const [reordering, setReordering] = useState(false)
  // Pipelines and their stages are owner/admin configuration on the server
  // (pipelines/service.ts); everyone else gets a read-only view.
  const canConfigure = useWorkspaceAccess().can("admin")

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await apiFetch<PipelineDetail>(`/api/v1/pipelines/${id}`)
      setPipeline(data)
      setName(data.name)
      setStatus(data.status)
      setDescription(data.description ?? "")
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load this pipeline.")
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  const persistOrder = async (orderedIds: string[]) => {
    setReordering(true)
    try {
      const stages = await apiFetch<PipelineStage[]>(`/api/v1/pipelines/${id}/stages/reorder`, {
        method: "POST",
        body: { order: orderedIds },
      })
      setPipeline((prev) => (prev ? { ...prev, stages } : prev))
    } catch (err) {
      toast({
        title: "Reorder failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
      await load()
    } finally {
      setReordering(false)
      setDragId(null)
    }
  }

  const moveStage = (stageId: string, direction: -1 | 1) => {
    if (!pipeline) return
    const ids = pipeline.stages.map((s) => s.id)
    const index = ids.indexOf(stageId)
    const target = index + direction
    if (index < 0 || target < 0 || target >= ids.length) return
    const next = [...ids]
    const [moved] = next.splice(index, 1)
    next.splice(target, 0, moved as string)
    setPipeline({ ...pipeline, stages: orderStages(pipeline.stages, next) })
    void persistOrder(next)
  }

  const onDropStage = (targetId: string) => {
    if (!pipeline || !dragId || dragId === targetId) {
      setDragId(null)
      return
    }
    const ids = pipeline.stages.map((s) => s.id).filter((stageId) => stageId !== dragId)
    const targetIndex = ids.indexOf(targetId)
    ids.splice(targetIndex < 0 ? ids.length : targetIndex, 0, dragId)
    setPipeline({ ...pipeline, stages: orderStages(pipeline.stages, ids) })
    void persistOrder(ids)
  }

  const addStage = async (e: React.FormEvent) => {
    e.preventDefault()
    if (newStage.trim() === "") return
    try {
      const stage = await apiFetch<PipelineStage>(`/api/v1/pipelines/${id}/stages`, {
        method: "POST",
        body: { name: newStage.trim() },
      })
      setPipeline((prev) => (prev ? { ...prev, stages: [...prev.stages, stage] } : prev))
      setNewStage("")
      toast({ title: "Stage added" })
    } catch (err) {
      toast({
        title: "Could not add stage",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    }
  }

  const removeStage = async (stageId: string) => {
    try {
      await apiFetch(`/api/v1/pipelines/${id}/stages/${stageId}`, { method: "DELETE" })
      setPipeline((prev) =>
        prev ? { ...prev, stages: prev.stages.filter((s) => s.id !== stageId) } : prev,
      )
    } catch (err) {
      toast({
        title: "Could not remove stage",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    }
  }

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      const updated = await apiFetch<PipelineDetail>(`/api/v1/pipelines/${id}`, {
        method: "PATCH",
        body: {
          name: name.trim(),
          status,
          description: description.trim() === "" ? null : description.trim(),
        },
      })
      setPipeline(updated)
      toast({ title: "Pipeline updated" })
    } catch (err) {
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
      await apiFetch(`/api/v1/pipelines/${id}`, { method: "DELETE" })
      toast({ title: "Pipeline deleted", description: "It can be restored from trash." })
      router.push("/app/pipelines")
    } catch (err) {
      toast({
        title: "Delete failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    }
  }

  if (loading) {
    return (
      <div
        className="mx-auto flex max-w-[1440px] flex-col gap-4"
        aria-busy="true"
        aria-label="Loading pipeline"
      >
        <Skeleton className="h-8 w-32 rounded-pill" />
        <Skeleton className="h-[200px] w-full rounded-card" />
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <Skeleton className="h-[440px] rounded-card" />
          <div className="flex flex-col gap-4">
            <Skeleton className="h-[320px] rounded-card" />
            <Skeleton className="h-[200px] rounded-card" />
          </div>
        </div>
      </div>
    )
  }

  if (error !== null || pipeline === null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        <BackLink href="/app/pipelines" label="Pipelines" className="mb-4" />
        <Card>
          <ErrorState
            message={error ?? "This pipeline does not exist."}
            onRetry={() => void load()}
          />
        </Card>
      </div>
    )
  }

  const won = pipeline.stages.filter((s) => s.isWon).length
  const lost = pipeline.stages.filter((s) => s.isLost).length

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/pipelines" label="Pipelines" className="mb-4" />

      <RecordHero
        name={pipeline.name}
        actions={
          <>
            <QuickAction
              label="Deals"
              icon={PAGE_ICONS.arrowUpRight}
              tone="plain"
              href="/app/deals"
            />
            <span className="ml-auto" />
            {canConfigure ? (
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
          title={pipeline.name}
          subtitle={
            pipeline.description ?? `${pipeline.stages.length} stages · ${won} won · ${lost} lost`
          }
          status={{
            label: pipeline.status,
            tone: pipeline.status === "active" ? "success" : "secondary",
          }}
        />
      </RecordHero>

      <DetailGrid
        main={
          <Card>
            <Tabs
              value={tab}
              onValueChange={setTab}
              ariaLabel="Pipeline sections"
              items={[
                {
                  value: "overview",
                  label: "Overview",
                  content: (
                    <section aria-label="Stages" className="flex flex-col gap-4 pt-1">
                      <div className="flex items-baseline justify-between gap-3">
                        <h2 className="text-[15px] font-semibold text-ink-primary">Stages</h2>
                        <p className="text-[13px] text-ink-muted">
                          {canConfigure
                            ? "Drag to reorder"
                            : "Only workspace admins and owners can change stages"}
                        </p>
                      </div>
                      {pipeline.stages.length === 0 ? (
                        <EmptyState
                          title="No stages yet"
                          description={
                            canConfigure
                              ? "Add the first stage below to model this process."
                              : "A workspace admin or owner adds the stages."
                          }
                        />
                      ) : (
                        <ol className="flex flex-col gap-2" aria-label="Pipeline stages">
                          {pipeline.stages.map((stage, index) => {
                            const pct = Math.max(0, Math.min(100, stage.probability))
                            return (
                              <li
                                key={stage.id}
                                draggable={canConfigure}
                                onDragStart={() => setDragId(stage.id)}
                                onDragOver={(e) => e.preventDefault()}
                                onDrop={() => {
                                  if (canConfigure) onDropStage(stage.id)
                                }}
                                className={cn(
                                  "flex items-center gap-3 rounded-[16px] bg-surface-2 p-2.5 pl-3 text-sm transition-opacity",
                                  dragId === stage.id && "opacity-60",
                                )}
                                aria-label={`Stage ${index + 1}: ${stage.name}`}
                              >
                                {canConfigure ? (
                                  <span
                                    className="cursor-grab select-none text-ink-muted"
                                    aria-hidden="true"
                                    title="Drag to reorder"
                                  >
                                    ⋮⋮
                                  </span>
                                ) : null}
                                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface-1 text-[12px] font-semibold tabular-nums text-ink-secondary">
                                  {index + 1}
                                </span>
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate font-semibold text-ink-primary">
                                    {stage.name}
                                  </span>
                                  <span
                                    aria-hidden="true"
                                    className="hatch relative mt-1.5 block h-1.5 w-full max-w-[220px] overflow-hidden rounded-pill"
                                  >
                                    <span
                                      className={cn(
                                        "absolute inset-y-0 left-0 rounded-pill",
                                        stage.isLost
                                          ? "bg-bad"
                                          : stage.isWon
                                            ? "bg-good"
                                            : "bg-brand",
                                      )}
                                      style={{ width: `${stage.isLost ? 100 : pct}%` }}
                                    />
                                  </span>
                                </span>
                                <Badge
                                  tone={
                                    stage.isWon
                                      ? "success"
                                      : stage.isLost
                                        ? "destructive"
                                        : "secondary"
                                  }
                                >
                                  {stageLabel(stage)}
                                </Badge>
                                {canConfigure ? (
                                  <span className="flex items-center gap-0.5">
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="icon"
                                      className="h-8 w-8"
                                      aria-label={`Move ${stage.name} up`}
                                      disabled={index === 0 || reordering}
                                      onClick={() => moveStage(stage.id, -1)}
                                    >
                                      ↑
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="icon"
                                      className="h-8 w-8"
                                      aria-label={`Move ${stage.name} down`}
                                      disabled={index === pipeline.stages.length - 1 || reordering}
                                      onClick={() => moveStage(stage.id, 1)}
                                    >
                                      ↓
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="icon"
                                      className="h-8 w-8 hover:bg-bad-soft hover:text-bad"
                                      aria-label={`Remove ${stage.name}`}
                                      onClick={() => void removeStage(stage.id)}
                                    >
                                      <CloseGlyph />
                                    </Button>
                                  </span>
                                ) : null}
                              </li>
                            )
                          })}
                        </ol>
                      )}
                      {canConfigure ? (
                        <form
                          onSubmit={addStage}
                          className="flex flex-wrap items-center gap-2 rounded-[16px] border border-dashed border-border-strong p-2"
                        >
                          <TextField
                            value={newStage}
                            onChange={(e) => setNewStage(e.currentTarget.value)}
                            placeholder="New stage name…"
                            aria-label="New stage name"
                            className="min-w-0 flex-1 border-0 bg-transparent shadow-none"
                          />
                          <Button type="submit" size="sm">
                            <Icon className="h-4 w-4">{PAGE_ICONS.plus}</Icon>
                            Add stage
                          </Button>
                        </form>
                      ) : null}
                    </section>
                  ),
                },
                {
                  value: "activity",
                  label: "Activity",
                  content: (
                    <div className="pt-2">
                      <Timeline
                        items={[
                          {
                            id: "created",
                            actor: "System",
                            timestamp: new Date(pipeline.createdAt).toLocaleString(),
                            dateTime: pipeline.createdAt,
                            body: "Pipeline created.",
                          },
                          {
                            id: "updated",
                            actor: "System",
                            timestamp: new Date(pipeline.updatedAt).toLocaleString(),
                            dateTime: pipeline.updatedAt,
                            body: "Pipeline last updated.",
                          },
                        ]}
                      />
                    </div>
                  ),
                },
              ]}
            />
          </Card>
        }
        side={
          <>
            {canConfigure ? (
              <Card aria-labelledby="pipeline-edit-title">
                <CardHeader id="pipeline-edit-title" title="Edit" />
                <form onSubmit={save} aria-label="Edit pipeline" className="flex flex-col gap-4">
                  <Field label="Name" htmlFor="pipeline-name">
                    <TextField
                      id="pipeline-name"
                      value={name}
                      onChange={(e) => setName(e.currentTarget.value)}
                    />
                  </Field>
                  <Field label="Status" htmlFor="pipeline-status">
                    <Select
                      id="pipeline-status"
                      value={status}
                      onChange={(e) => setStatus(e.currentTarget.value)}
                      options={STATUS_OPTIONS}
                    />
                  </Field>
                  <Field label="Description" htmlFor="pipeline-description">
                    <TextArea
                      id="pipeline-description"
                      value={description}
                      onChange={(e) => setDescription(e.currentTarget.value)}
                    />
                  </Field>
                  <div>
                    <Button type="submit" disabled={saving}>
                      {saving ? "Saving…" : "Save changes"}
                    </Button>
                  </div>
                </form>
              </Card>
            ) : null}
            <Card aria-labelledby="pipeline-about-title">
              <CardHeader id="pipeline-about-title" title="About" />
              <PropertyList
                items={[
                  {
                    label: "Stages",
                    value: <span className="tabular-nums">{pipeline.stages.length}</span>,
                  },
                  { label: "Won stages", value: <span className="tabular-nums">{won}</span> },
                  { label: "Lost stages", value: <span className="tabular-nums">{lost}</span> },
                  { label: "Default", value: pipeline.isDefault ? "Yes" : "No" },
                  { label: "Created", value: new Date(pipeline.createdAt).toLocaleDateString() },
                ]}
              />
            </Card>
          </>
        }
      />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${pipeline.name}?`}
        description="The pipeline moves to trash and can be restored."
        confirmLabel="Delete"
        danger
        onConfirm={() => void remove()}
      />
    </div>
  )
}

function orderStages(stages: PipelineStage[], orderedIds: string[]): PipelineStage[] {
  const byId = new Map(stages.map((s) => [s.id, s]))
  return orderedIds.flatMap((id, position) => {
    const stage = byId.get(id)
    return stage ? [{ ...stage, position }] : []
  })
}
