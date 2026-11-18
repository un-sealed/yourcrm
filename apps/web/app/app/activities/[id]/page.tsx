"use client"

import { useCallback, useEffect, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import {
  Badge,
  Button,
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
  toast,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch } from "@/lib/api-client"
import { useWorkspaceAccess } from "@/lib/use-me"
import {
  BackLink,
  Card,
  CardHeader,
  DetailGrid,
  PAGE_ICONS,
  PropertyList,
  QuickAction,
  RecordHero,
} from "@/components/page"
import type { ActivitiesListResponse, Activity } from "../_components/types"

const TYPE_OPTIONS = [
  { value: "note", label: "Note" },
  { value: "call", label: "Call" },
  { value: "meeting", label: "Meeting" },
  { value: "email", label: "Email" },
]

const STATUS_OPTIONS = [
  { value: "open", label: "Open" },
  { value: "completed", label: "Completed" },
  { value: "cancelled", label: "Cancelled" },
]

const CHECK_ICON = <path d="M20 6 9 17l-5-5" />

function statusTone(status: string): "success" | "secondary" | "warning" {
  if (status === "completed") return "success"
  if (status === "cancelled") return "secondary"
  return "warning"
}

/** Activity detail: header, tabbed overview/timeline, inline edit, complete, delete. */
export default function ActivityDetailPage() {
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const id = params.id
  const [activity, setActivity] = useState<Activity | null>(null)
  const [tab, setTab] = useState("overview")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [title, setTitle] = useState("")
  const [type, setType] = useState("note")
  const [status, setStatus] = useState("open")
  const [body, setBody] = useState("")
  const [timelineItems, setTimelineItems] = useState<
    { id: string; actor: string; timestamp: string; dateTime: string; body: string }[]
  >([])
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const access = useWorkspaceAccess()
  const canUpdate = access.can("update")

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await apiFetch<Activity>(`/api/v1/activities/${id}`)
      setActivity(data)
      setTitle(data.title)
      setType(data.type)
      setStatus(data.status)
      setBody(data.body ?? "")
      if (data.subjectType && data.subjectId) {
        try {
          const feed = await apiFetch<ActivitiesListResponse["data"]>(
            `/api/v1/activities/timeline?subjectType=${encodeURIComponent(data.subjectType)}&subjectId=${encodeURIComponent(data.subjectId)}`,
          )
          setTimelineItems(
            feed.map((item) => ({
              id: item.id,
              actor: "System",
              timestamp: new Date(item.createdAt).toLocaleString(),
              dateTime: item.createdAt,
              body: `${item.title} (${item.type}, ${item.status})`,
            })),
          )
        } catch {
          setTimelineItems([])
        }
      } else {
        setTimelineItems([
          {
            id: "created",
            actor: "System",
            timestamp: new Date(data.createdAt).toLocaleString(),
            dateTime: data.createdAt,
            body: "Activity created.",
          },
          {
            id: "updated",
            actor: "System",
            timestamp: new Date(data.updatedAt).toLocaleString(),
            dateTime: data.updatedAt,
            body: "Activity last updated.",
          },
        ])
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load this activity.")
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      const updated = await apiFetch<Activity>(`/api/v1/activities/${id}`, {
        method: "PATCH",
        body: {
          title: title.trim(),
          type,
          status,
          body: body.trim() === "" ? null : body.trim(),
        },
      })
      setActivity(updated)
      toast({ title: "Activity updated" })
    } catch (err) {
      toast({
        title: "Update failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setSaving(false)
    }
  }

  const complete = async () => {
    try {
      const updated = await apiFetch<Activity>(`/api/v1/activities/${id}/complete`, {
        method: "POST",
      })
      setActivity(updated)
      setStatus(updated.status)
      toast({ title: "Activity completed" })
    } catch (err) {
      toast({
        title: "Complete failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    }
  }

  const remove = async () => {
    try {
      await apiFetch(`/api/v1/activities/${id}`, { method: "DELETE" })
      toast({ title: "Activity deleted", description: "It can be restored from trash." })
      router.push("/app/activities")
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
        aria-label="Loading activity"
      >
        <Skeleton className="h-8 w-28 rounded-pill" />
        <Skeleton className="h-[200px] w-full rounded-card" />
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <Skeleton className="h-[420px] rounded-card" />
          <div className="flex flex-col gap-4">
            <Skeleton className="h-[200px] rounded-card" />
            <Skeleton className="h-[160px] rounded-card" />
          </div>
        </div>
      </div>
    )
  }

  if (error !== null || activity === null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        <BackLink href="/app/activities" label="Activities" className="mb-4" />
        <Card>
          <ErrorState
            message={error ?? "This activity does not exist."}
            onRetry={() => void load()}
          />
        </Card>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/activities" label="Activities" className="mb-4" />

      <RecordHero
        name={activity.title}
        actions={
          <>
            {canUpdate && activity.status !== "completed" ? (
              <QuickAction
                label="Mark completed"
                icon={CHECK_ICON}
                onClick={() => void complete()}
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
          title={activity.title}
          subtitle={<span className="capitalize">{`${activity.type} · ${activity.status}`}</span>}
          status={{ label: activity.status, tone: statusTone(activity.status) }}
          owner={undefined}
        />
      </RecordHero>

      <DetailGrid
        main={
          <Card>
            <Tabs
              value={tab}
              onValueChange={setTab}
              ariaLabel="Activity sections"
              items={[
                {
                  value: "overview",
                  label: "Overview",
                  content: (
                    <section aria-label="Edit activity" className="pt-1">
                      <form onSubmit={save} className="flex flex-col gap-4">
                        <fieldset disabled={!canUpdate} className="contents">
                          <Field label="Title" htmlFor="activity-title">
                            <TextField
                              id="activity-title"
                              value={title}
                              onChange={(e) => setTitle(e.currentTarget.value)}
                            />
                          </Field>
                          <div className="grid gap-4 sm:grid-cols-2">
                            <Field label="Type" htmlFor="activity-type">
                              <Select
                                id="activity-type"
                                value={type}
                                onChange={(e) => setType(e.currentTarget.value)}
                                options={TYPE_OPTIONS}
                              />
                            </Field>
                            <Field label="Status" htmlFor="activity-status">
                              <Select
                                id="activity-status"
                                value={status}
                                onChange={(e) => setStatus(e.currentTarget.value)}
                                options={STATUS_OPTIONS}
                              />
                            </Field>
                          </div>
                          <Field label="Notes" htmlFor="activity-body">
                            <TextArea
                              id="activity-body"
                              rows={6}
                              value={body}
                              onChange={(e) => setBody(e.currentTarget.value)}
                            />
                          </Field>
                          <div>
                            <Button
                              type="submit"
                              disabled={saving || !canUpdate}
                              title={access.reason("update") ?? undefined}
                            >
                              {saving ? "Saving…" : "Save changes"}
                            </Button>
                          </div>
                        </fieldset>
                      </form>
                    </section>
                  ),
                },
                {
                  value: "timeline",
                  label: "Timeline",
                  content: (
                    <div className="pt-2">
                      {timelineItems.length === 0 ? (
                        <EmptyState
                          title="No timeline entries"
                          description="Activities linked to this record will appear here."
                        />
                      ) : (
                        <Timeline items={timelineItems} />
                      )}
                    </div>
                  ),
                },
              ]}
            />
          </Card>
        }
        side={
          <>
            <Card aria-labelledby="activity-details-title">
              <CardHeader id="activity-details-title" title="Details" />
              <PropertyList
                items={[
                  { label: "Type", value: <Badge tone="secondary">{activity.type}</Badge> },
                  {
                    label: "Status",
                    value: <Badge tone={statusTone(activity.status)}>{activity.status}</Badge>,
                  },
                  {
                    label: "Subject",
                    value: activity.subjectType ? (
                      <span>
                        <span className="capitalize">{activity.subjectType}</span>
                        <span className="font-normal text-ink-muted"> · {activity.subjectId}</span>
                      </span>
                    ) : (
                      <span className="font-normal text-ink-muted">No linked record</span>
                    ),
                  },
                  {
                    label: "Created",
                    value: new Date(activity.createdAt).toLocaleDateString(),
                  },
                  {
                    label: "Last updated",
                    value: new Date(activity.updatedAt).toLocaleDateString(),
                  },
                ]}
              />
            </Card>
            <Card aria-labelledby="activity-notes-title">
              <CardHeader id="activity-notes-title" title="Notes" />
              {activity.body ? (
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink-secondary">
                  {activity.body}
                </p>
              ) : (
                <EmptyState
                  className="py-6"
                  title="No notes"
                  description="Add context to this activity with the edit form."
                />
              )}
            </Card>
          </>
        }
      />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${activity.title}?`}
        description="The activity moves to trash and can be restored."
        confirmLabel="Delete"
        danger
        onConfirm={() => void remove()}
      />
    </div>
  )
}
