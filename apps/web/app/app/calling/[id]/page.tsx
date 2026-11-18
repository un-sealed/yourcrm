"use client"

import { useCallback, useEffect, useState } from "react"
import { useParams } from "next/navigation"
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Field,
  RecordHeader,
  Skeleton,
  Tabs,
  TextArea,
  TextField,
  Timeline,
  toast,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch } from "@/lib/api-client"
import {
  BackLink,
  Card,
  CardHeader,
  DetailGrid,
  Icon,
  PropertyList,
  QuickAction,
} from "@/components/page"
import { CALL_ICONS, CallGlyph, formatDuration } from "../_components/call-glyph"
import { CALL_STATUS_LABELS, statusTone, type CallDetail } from "../types"
import { useWorkspaceAccess } from "@/lib/use-me"

/** Call detail: header with status/actions, editable disposition/notes, recordings (consent-gated), timeline. */
export default function CallDetailPage() {
  const access = useWorkspaceAccess()
  const canUpdate = access.can("update")
  const params = useParams<{ id: string }>()
  const id = params.id
  const [detail, setDetail] = useState<CallDetail | null>(null)
  const [tab, setTab] = useState("overview")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [disposition, setDisposition] = useState("")
  const [notes, setNotes] = useState("")
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await apiFetch<CallDetail>(`/api/v1/calling/${id}`)
      setDetail(data)
      setDisposition(data.call.disposition ?? "")
      setNotes(data.call.notes ?? "")
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load this call.")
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
      await apiFetch(`/api/v1/calling/${id}`, {
        method: "PATCH",
        body: {
          disposition: disposition.trim() === "" ? null : disposition.trim(),
          notes: notes.trim() === "" ? null : notes.trim(),
        },
      })
      toast({ title: "Call updated" })
      await load()
    } catch (err) {
      toast({
        title: "Update failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div
        className="mx-auto flex max-w-[1440px] flex-col gap-4"
        aria-busy="true"
        aria-label="Loading call"
      >
        <Skeleton className="h-8 w-28 rounded-pill" />
        <Skeleton className="h-[220px] w-full rounded-card" />
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <Skeleton className="h-[360px] rounded-card" />
          <Skeleton className="h-[360px] rounded-card" />
        </div>
      </div>
    )
  }

  if (error !== null || detail === null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        <BackLink href="/app/calling" label="Calling" className="mb-4" />
        <Card>
          <ErrorState message={error ?? "This call does not exist."} onRetry={() => void load()} />
        </Card>
      </div>
    )
  }

  const { call, recordings } = detail
  const otherParty = call.direction === "inbound" ? call.fromNumber : call.toNumber

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/calling" label="Calling" className="mb-4" />

      {/* Same shape as the kit's RecordHero, with a direction glyph in place of a monogram. */}
      <Card className="mb-4">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
          <CallGlyph direction={call.direction} size="xl" />
          <div className="min-w-0 flex-1">
            <RecordHeader
              title={`${call.direction === "inbound" ? "Inbound" : "Outbound"} call`}
              subtitle={`${call.fromNumber} → ${call.toNumber}`}
              status={{ label: CALL_STATUS_LABELS[call.status], tone: statusTone(call.status) }}
              owner={undefined}
            />
          </div>
        </div>
        <div className="mt-5 flex flex-wrap gap-1 border-t border-border pt-4">
          <QuickAction label="Call again" icon={CALL_ICONS.phone} href={`tel:${otherParty}`} />
        </div>
      </Card>

      <DetailGrid
        main={
          <Card>
            <Tabs
              value={tab}
              onValueChange={setTab}
              ariaLabel="Call sections"
              items={[
                {
                  value: "overview",
                  label: "Overview",
                  content: (
                    <section aria-label="Edit call" className="pt-1">
                      <form onSubmit={save} className="flex flex-col gap-4">
                        <Field label="Disposition" htmlFor="call-disposition">
                          <TextField
                            id="call-disposition"
                            disabled={!canUpdate}
                            value={disposition}
                            onChange={(e) => setDisposition(e.currentTarget.value)}
                            placeholder="Interested, follow up next week"
                          />
                        </Field>
                        <Field label="Notes" htmlFor="call-notes">
                          <TextArea
                            id="call-notes"
                            disabled={!canUpdate}
                            rows={6}
                            value={notes}
                            onChange={(e) => setNotes(e.currentTarget.value)}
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
                      </form>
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
                            timestamp: new Date(call.createdAt).toLocaleString(),
                            dateTime: call.createdAt,
                            body: `Call logged (${call.source === "manual" ? "manual" : "click-to-call"}).`,
                          },
                          ...(call.startedAt
                            ? [
                                {
                                  id: "started",
                                  actor: "System",
                                  timestamp: new Date(call.startedAt).toLocaleString(),
                                  dateTime: call.startedAt,
                                  body: "Call started.",
                                },
                              ]
                            : []),
                          ...(call.endedAt
                            ? [
                                {
                                  id: "ended",
                                  actor: "System",
                                  timestamp: new Date(call.endedAt).toLocaleString(),
                                  dateTime: call.endedAt,
                                  body: `Call ended (${CALL_STATUS_LABELS[call.status]}).`,
                                },
                              ]
                            : []),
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
            <Card aria-label="Call properties">
              <CardHeader title="Properties" />
              <PropertyList
                items={[
                  {
                    label: "Source",
                    value: call.source === "manual" ? "Manually logged" : "Click-to-call",
                  },
                  {
                    label: "Duration",
                    value:
                      call.durationSeconds !== null ? (
                        <span className="tabular-nums">{formatDuration(call.durationSeconds)}</span>
                      ) : null,
                  },
                  {
                    label: "Recording consent",
                    value: (
                      <Badge tone={call.recordingConsent ? "success" : "secondary"}>
                        {call.recordingConsent ? "Granted" : "Not granted"}
                      </Badge>
                    ),
                  },
                  {
                    label: "Logged",
                    value: new Date(call.createdAt).toLocaleString(),
                  },
                  ...(call.errorMessage
                    ? [
                        {
                          label: "Provider error",
                          value: <span className="text-bad">{call.errorMessage}</span>,
                        },
                      ]
                    : []),
                ]}
              />
            </Card>
            <Card aria-labelledby="call-recordings-title">
              <CardHeader id="call-recordings-title" title="Recordings" />
              {recordings.length === 0 ? (
                <EmptyState
                  className="py-6"
                  icon={<Icon className="h-6 w-6">{CALL_ICONS.play}</Icon>}
                  title="No recordings"
                  description={
                    call.recordingConsent
                      ? "No recording has been attached to this call yet."
                      : "Recording consent has not been granted for this call."
                  }
                />
              ) : (
                <ul className="flex flex-col gap-2">
                  {recordings.map((recording) => (
                    <li key={recording.id}>
                      <a
                        href={recording.url}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-3 rounded-[16px] bg-surface-2 p-3 transition-colors hover:bg-border"
                      >
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand text-surface-1">
                          <Icon className="h-4 w-4">{CALL_ICONS.play}</Icon>
                        </span>
                        <span className="min-w-0 flex-1 text-sm font-semibold text-ink-primary">
                          Recording
                        </span>
                        {recording.durationSeconds !== null ? (
                          <span className="text-[13px] tabular-nums text-ink-muted">
                            {formatDuration(recording.durationSeconds)}
                          </span>
                        ) : null}
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </>
        }
      />
    </div>
  )
}
