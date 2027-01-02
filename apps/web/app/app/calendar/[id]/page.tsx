"use client"

import { useCallback, useEffect, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import {
  Badge,
  ConfirmDialog,
  ErrorState,
  RecordHeader,
  Skeleton,
  Tabs,
  Timeline,
  toast,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch, apiFetchRaw } from "@/lib/api-client"
import { useWorkspaceAccess } from "@/lib/use-me"
import {
  eventFormValuesFromDetail,
  EventForm,
  toSubmitPayload,
  type EventFormValues,
} from "../event-form"
import {
  BackLink,
  Card,
  CardHeader,
  DetailGrid,
  Monogram,
  PAGE_ICONS,
  PropertyList,
  QuickAction,
  RecordHero,
} from "@/components/page"
import { formatEventDateTime, localCalendarDateKey } from "../local-time"
import type { CalendarEventDetail, CalendarEventDetailResponse } from "../types"

const AGENDA_ICON = <path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01" />

/** Calendar event detail: header, tabbed overview/edit/activity, delete/restore. */
export default function CalendarEventDetailPage() {
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const id = params.id
  const [event, setEvent] = useState<CalendarEventDetail | null>(null)
  const [workspaceTimezone, setWorkspaceTimezone] = useState("UTC")
  const [tab, setTab] = useState("overview")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [values, setValues] = useState<EventFormValues | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const access = useWorkspaceAccess()

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await apiFetchRaw<CalendarEventDetailResponse>(`/api/v1/calendar-events/${id}`)
      setEvent(res.data)
      setWorkspaceTimezone(res.workspaceTimezone)
      setValues(eventFormValuesFromDetail(res.data, res.workspaceTimezone))
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load this event.")
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  const save = async () => {
    if (!values) return
    setSaveError(null)
    setSaving(true)
    try {
      const payload = toSubmitPayload(values, workspaceTimezone)
      await apiFetch(`/api/v1/calendar-events/${id}`, { method: "PATCH", body: payload })
      toast({ title: "Event updated" })
      await load()
    } catch (err) {
      setSaveError(err instanceof ApiError ? err.message : "Could not save changes.")
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    try {
      await apiFetch(`/api/v1/calendar-events/${id}`, { method: "DELETE" })
      toast({ title: "Event deleted", description: "It can be restored from trash." })
      router.push("/app/calendar")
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
        aria-label="Loading event"
      >
        <Skeleton className="h-8 w-28 rounded-pill" />
        <Skeleton className="h-[200px] w-full rounded-card" />
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <Skeleton className="h-[420px] rounded-card" />
          <Skeleton className="h-[320px] rounded-card" />
        </div>
      </div>
    )
  }

  if (error !== null || event === null || values === null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        <BackLink href="/app/calendar" label="Calendar" className="mb-4" />
        <Card>
          <ErrorState message={error ?? "This event does not exist."} onRetry={() => void load()} />
        </Card>
      </div>
    )
  }

  const dayKey = localCalendarDateKey(event.startAt, workspaceTimezone)

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/calendar" label="Calendar" className="mb-4" />

      <RecordHero
        name={event.title}
        actions={
          <>
            <QuickAction
              label="Agenda"
              icon={AGENDA_ICON}
              href={`/app/calendar/agenda?date=${dayKey}`}
            />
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
          title={event.title}
          subtitle={`${formatEventDateTime(event.startAt, workspaceTimezone)} – ${formatEventDateTime(
            event.endAt,
            workspaceTimezone,
          )} (${workspaceTimezone})`}
          status={{
            label: event.status,
            tone: event.status === "confirmed" ? "success" : "secondary",
          }}
        />
      </RecordHero>

      <DetailGrid
        main={
          <Card>
            <Tabs
              value={tab}
              onValueChange={setTab}
              ariaLabel="Event sections"
              items={[
                {
                  value: "overview",
                  label: "Overview",
                  content: (
                    <section aria-label="Edit event" className="pt-1">
                      <EventForm
                        values={values}
                        onChange={setValues}
                        onSubmit={() => void save()}
                        onCancel={() =>
                          setValues(eventFormValuesFromDetail(event, workspaceTimezone))
                        }
                        submitting={saving}
                        submitLabel="Save changes"
                        error={saveError}
                        disabledReason={
                          access.can("update")
                            ? null
                            : (access.reason("update") ?? "Checking your access…")
                        }
                      />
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
                            timestamp: formatEventDateTime(event.createdAt, workspaceTimezone),
                            dateTime: event.createdAt,
                            body: "Event created.",
                          },
                          {
                            id: "updated",
                            actor: "System",
                            timestamp: formatEventDateTime(event.updatedAt, workspaceTimezone),
                            dateTime: event.updatedAt,
                            body: "Event last updated.",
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
            <Card aria-label="Event details">
              <CardHeader title="Details" />
              <PropertyList
                items={[
                  {
                    label: "Starts",
                    value: (
                      <span className="tabular-nums">
                        {formatEventDateTime(event.startAt, workspaceTimezone)}
                      </span>
                    ),
                  },
                  {
                    label: "Ends",
                    value: (
                      <span className="tabular-nums">
                        {formatEventDateTime(event.endAt, workspaceTimezone)}
                      </span>
                    ),
                  },
                  { label: "All-day", value: event.allDay ? "Yes" : "No" },
                  { label: "Location", value: event.location },
                  { label: "Timezone", value: workspaceTimezone },
                ]}
              />
              {event.description ? (
                <div className="mt-4 rounded-[16px] bg-surface-2 p-4">
                  <h3 className="text-[13px] font-semibold text-ink-muted">Description</h3>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-ink-primary">
                    {event.description}
                  </p>
                </div>
              ) : null}
            </Card>
            <Card aria-labelledby="event-attendees-title">
              <CardHeader
                id="event-attendees-title"
                title="Attendees"
                action={
                  event.attendees.length > 0 ? (
                    <span className="rounded-pill bg-surface-2 px-2.5 py-1 text-[12px] font-semibold tabular-nums text-ink-secondary">
                      {event.attendees.length}
                    </span>
                  ) : undefined
                }
              />
              {event.attendees.length === 0 ? (
                <p className="text-sm text-ink-muted">No attendees.</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {event.attendees.map((a) => {
                    const label = a.userId ? `User ${a.userId}` : (a.email ?? "")
                    return (
                      <li
                        key={a.id}
                        className="flex items-center gap-3 rounded-[16px] bg-surface-2 p-3"
                      >
                        <Monogram name={a.name ?? label} size="sm" />
                        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-ink-primary">
                          {label}
                        </span>
                        <Badge
                          tone={
                            a.responseStatus === "accepted"
                              ? "success"
                              : a.responseStatus === "declined"
                                ? "destructive"
                                : "secondary"
                          }
                        >
                          {a.responseStatus}
                        </Badge>
                      </li>
                    )
                  })}
                </ul>
              )}
            </Card>
          </>
        }
      />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${event.title}?`}
        description="The event moves to trash and can be restored."
        confirmLabel="Delete"
        danger
        onConfirm={() => void remove()}
      />
    </div>
  )
}
