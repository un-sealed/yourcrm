"use client"

import { useCallback, useEffect, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import {
  Badge,
  Button,
  cn,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  RecordHeader,
  Skeleton,
  TextField,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch, apiFetchRaw } from "@/lib/api-client"
import {
  ActionLink,
  BackLink,
  Card,
  CardHeader,
  DetailGrid,
  Icon,
  Monogram,
  PAGE_ICONS,
  PropertyList,
  RecordHero,
} from "@/components/page"
import {
  areSequenceStepsValid,
  SequenceStepEditor,
  toSequenceStepDraft,
  toSequenceStepsPayload,
  type SequenceStepDraft,
} from "../step-editor"
import {
  enrollmentStatusTone,
  exitReasonLabel,
  formatSequenceTimestamp,
  nextSequenceStatuses,
  sequenceStatusTone,
  summarizeSequenceStats,
  SEQUENCE_STATUS_LABELS,
  type Sequence,
  type SequenceCatalogue,
  type SequenceDetail,
  type SequenceEnrollment,
  type SequenceEnrollmentListResponse,
  type SequenceStats,
  type SequenceStatus,
} from "../types"
import { useWorkspaceAccess } from "@/lib/use-me"

/**
 * Sequence detail (spec 47 §4, P0): the step editor, the enrollment list
 * and the stop controls, on one page.
 *
 * Three things this page is careful about:
 *  - ACTIVATING is a deliberate, confirmed act. It is what starts sending.
 *  - Every list refetches after a mutation rather than patching state
 *    optimistically: whether a drip is still running is a server fact
 *    (the prospect may have replied a second ago), and guessing it wrong
 *    is exactly the failure this module exists to prevent.
 *  - Editing a live sequence is allowed and says so. Steps somebody has
 *    already passed are never re-sent.
 */
export default function SequenceDetailPage() {
  const access = useWorkspaceAccess()
  const canUpdate = access.can("update")
  const updateDenied = access.reason("update") ?? undefined
  const params = useParams<{ id: string }>()
  const id = typeof params.id === "string" ? params.id : ""
  const router = useRouter()

  const [sequence, setSequence] = useState<SequenceDetail | null>(null)
  const [catalogue, setCatalogue] = useState<SequenceCatalogue | null>(null)
  const [stats, setStats] = useState<SequenceStats | null>(null)
  const [enrollments, setEnrollments] = useState<SequenceEnrollment[]>([])
  const [steps, setSteps] = useState<SequenceStepDraft[]>([])
  const [dirty, setDirty] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  const [personId, setPersonId] = useState("")
  const [confirmActivate, setConfirmActivate] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const load = useCallback(async () => {
    if (id === "") return
    setLoading(true)
    setError(null)
    try {
      const detail = await apiFetch<SequenceDetail>(`/api/v1/sequences/${id}`)
      setSequence(detail)
      setSteps(detail.steps.map(toSequenceStepDraft))
      setDirty(false)
      const [enrolled, counters] = await Promise.all([
        apiFetchRaw<SequenceEnrollmentListResponse>(`/api/v1/sequences/${id}/enrollments`),
        apiFetch<SequenceStats>(`/api/v1/sequences/${id}/stats`),
      ])
      setEnrollments(enrolled.data)
      setStats(counters)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load this sequence.")
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    apiFetch<SequenceCatalogue>("/api/v1/sequences/catalogue")
      .then(setCatalogue)
      .catch(() => {
        // The catalogue only supplies labels and limits; the editor works
        // without it, and the server validates either way.
      })
  }, [])

  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ""
    }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [dirty])

  const describeError = (err: unknown, fallback: string): string => {
    if (!(err instanceof ApiError)) return fallback
    if (err.code === "FORBIDDEN") {
      return "You do not have permission to do that. Activating a sequence needs permission to send email on the workspace's behalf."
    }
    return err.message
  }

  const saveSteps = async () => {
    setWorking(true)
    setActionError(null)
    try {
      await apiFetchRaw(`/api/v1/sequences/${id}/steps`, {
        method: "PUT",
        body: toSequenceStepsPayload(steps),
      })
      await load()
    } catch (err) {
      setActionError(describeError(err, "Could not save those steps."))
    } finally {
      setWorking(false)
    }
  }

  const setStatus = async (status: SequenceStatus) => {
    setWorking(true)
    setActionError(null)
    try {
      await apiFetch<Sequence>(`/api/v1/sequences/${id}/status`, {
        method: "POST",
        body: { status },
      })
      await load()
    } catch (err) {
      setActionError(describeError(err, "Could not change the status."))
    } finally {
      setWorking(false)
      setConfirmActivate(false)
    }
  }

  const enroll = async () => {
    setWorking(true)
    setActionError(null)
    try {
      await apiFetchRaw(`/api/v1/sequences/${id}/enrollments`, {
        method: "POST",
        body: { personId: personId.trim() },
      })
      setPersonId("")
      await load()
    } catch (err) {
      setActionError(describeError(err, "Could not enrol that person."))
    } finally {
      setWorking(false)
    }
  }

  const enrollmentAction = async (enrollment: SequenceEnrollment, path: string, body?: unknown) => {
    setWorking(true)
    setActionError(null)
    try {
      await apiFetchRaw(`/api/v1/sequences/enrollments/${enrollment.id}${path}`, {
        method: "POST",
        body: body ?? {},
      })
      await load()
    } catch (err) {
      setActionError(describeError(err, "That action could not be completed."))
    } finally {
      setWorking(false)
    }
  }

  const remove = async () => {
    setWorking(true)
    setActionError(null)
    try {
      await apiFetchRaw(`/api/v1/sequences/${id}`, { method: "DELETE" })
      router.push("/app/sequences")
    } catch (err) {
      setActionError(describeError(err, "Could not delete this sequence."))
      setWorking(false)
      setConfirmDelete(false)
    }
  }

  if (error !== null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        <BackLink href="/app/sequences" label="Sequences" className="mb-4" />
        <Card>
          <ErrorState message={error} onRetry={() => void load()} />
        </Card>
      </div>
    )
  }

  if (loading && sequence === null) {
    return (
      <div
        className="mx-auto flex max-w-[1440px] flex-col gap-4"
        aria-busy="true"
        aria-label="Loading sequence"
      >
        <Skeleton className="h-8 w-28 rounded-pill" />
        <Skeleton className="h-[200px] w-full rounded-card" />
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-[132px] rounded-card" />
          ))}
        </div>
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <Skeleton className="h-[420px] rounded-card" />
          <Skeleton className="h-[300px] rounded-card" />
        </div>
      </div>
    )
  }

  if (sequence === null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        <BackLink href="/app/sequences" label="Sequences" className="mb-4" />
        <Card>
          <EmptyState
            title="Sequence not found"
            description="It may have been deleted, or it belongs to another workspace."
            action={<ActionLink href="/app/sequences">Back to sequences</ActionLink>}
          />
        </Card>
      </div>
    )
  }

  const counters = summarizeSequenceStats(stats)
  const stopsOn = [
    sequence.exitOnReply ? "reply" : "no reply",
    ...(sequence.exitOnBounce ? ["bounce"] : []),
  ].join(", ")

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/sequences" label="Sequences" className="mb-4" />

      <RecordHero
        name={sequence.name}
        actions={
          <div className="flex w-full flex-wrap items-center gap-2">
            {nextSequenceStatuses(sequence)
              // Activating starts outbound sends (`send_external`); every
              // other transition is an `update` — mirror the service check.
              .filter((status) => access.can(status === "active" ? "send_external" : "update"))
              .map((status) => (
                <Button
                  key={status}
                  variant={status === "active" ? "default" : "secondary"}
                  disabled={working}
                  onClick={() =>
                    status === "active" ? setConfirmActivate(true) : void setStatus(status)
                  }
                >
                  {status === "active"
                    ? "Activate"
                    : status === "paused"
                      ? "Pause"
                      : status === "archived"
                        ? "Archive"
                        : "Back to draft"}
                </Button>
              ))}
            <span className="ml-auto" />
            {access.can("delete") ? (
              <Button
                variant="ghost"
                disabled={working}
                onClick={() => setConfirmDelete(true)}
                className="text-bad hover:bg-bad-soft hover:text-bad"
              >
                <Icon className="h-4 w-4">{PAGE_ICONS.trash}</Icon>
                Delete
              </Button>
            ) : null}
          </div>
        }
      >
        <RecordHeader
          title={sequence.name}
          subtitle={sequence.description ?? "No description"}
          status={{
            label: SEQUENCE_STATUS_LABELS[sequence.status] ?? sequence.status,
            tone: sequenceStatusTone(sequence.status),
          }}
        />
        <p className="mt-3 text-[13px] text-ink-muted">
          Stops on {stopsOn}, unsubscribe and manual removal.
        </p>
      </RecordHero>

      <dl className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: "Enrolled", value: counters.enrolled, volt: false },
          { label: "Active", value: counters.active, volt: true },
          { label: "Stopped", value: counters.stopped, volt: false },
          { label: "Emails sent", value: counters.sent, volt: false },
        ].map((tile) => (
          <div
            key={tile.label}
            className={cn(
              "flex min-h-[132px] flex-col justify-between rounded-card p-5 shadow-card",
              tile.volt ? "bg-volt text-volt-ink" : "bg-surface-1 text-ink-primary",
            )}
          >
            <dt
              className={cn(
                "text-[14px] font-medium",
                tile.volt ? "text-volt-ink" : "text-ink-secondary",
              )}
            >
              {tile.label}
            </dt>
            <dd className="text-[34px] font-light leading-none tracking-[-0.03em]">
              {tile.value.toLocaleString()}
            </dd>
          </div>
        ))}
      </dl>

      {actionError !== null ? (
        <p
          role="alert"
          className="mb-4 rounded-[16px] bg-bad-soft px-4 py-3 text-sm font-medium text-bad"
        >
          {actionError}
        </p>
      ) : null}

      <DetailGrid
        main={
          <>
            <Card aria-labelledby="sequence-steps-title">
              <CardHeader
                id="sequence-steps-title"
                title="Steps"
                subtitle="Each step runs after the delay you set, in order."
                action={
                  <Button
                    size="sm"
                    disabled={working || !canUpdate || !dirty || !areSequenceStepsValid(steps)}
                    title={updateDenied}
                    onClick={() => void saveSteps()}
                  >
                    {working ? "Saving…" : "Save steps"}
                  </Button>
                }
              />
              {sequence.status === "active" ? (
                <p className="mb-5 flex gap-3 rounded-[16px] bg-surface-2 px-4 py-3 text-sm text-ink-secondary">
                  <span aria-hidden="true" className="mt-1 h-2 w-2 shrink-0 rounded-full bg-good" />
                  This sequence is live. Editing is safe — anyone who has already passed a step will
                  never receive it again — but changes apply to everybody still ahead of it.
                </p>
              ) : null}
              <SequenceStepEditor
                steps={steps}
                catalogue={catalogue}
                disabled={working || !canUpdate}
                onChange={(next) => {
                  setSteps(next)
                  setDirty(true)
                }}
              />
            </Card>

            <Card aria-labelledby="sequence-enrollments-title">
              <CardHeader
                id="sequence-enrollments-title"
                title="Enrollments"
                subtitle={`${enrollments.length} ${enrollments.length === 1 ? "person" : "people"} on this page`}
              />
              {enrollments.length === 0 ? (
                <EmptyState
                  className="py-8"
                  title="Nobody is enrolled yet"
                  description="Enrol a person from the Add people card. Their first step runs after the delay you set on step 1."
                />
              ) : (
                <ul className="flex flex-col">
                  {enrollments.map((enrollment) => (
                    <li
                      key={enrollment.id}
                      className="flex flex-col gap-3 border-b border-border py-3.5 first:pt-0 last:border-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex min-w-0 items-start gap-3">
                        <Monogram name={enrollment.emailAddress} size="sm" />
                        <div className="flex min-w-0 flex-col gap-1">
                          <span className="flex flex-wrap items-center gap-2">
                            <span className="truncate font-semibold text-ink-primary">
                              {enrollment.emailAddress}
                            </span>
                            <Badge tone={enrollmentStatusTone(enrollment.status)}>
                              {enrollment.status}
                            </Badge>
                            {enrollment.exitReason !== null ? (
                              <Badge tone="outline">{exitReasonLabel(enrollment.exitReason)}</Badge>
                            ) : null}
                          </span>
                          <span className="text-[13px] text-ink-muted">
                            Step {enrollment.currentStepIndex + 1} · {enrollment.sentCount} sent ·
                            next {formatSequenceTimestamp(enrollment.nextRunAt)}
                          </span>
                          {enrollment.error !== null ? (
                            <span className="text-sm font-medium text-bad">{enrollment.error}</span>
                          ) : null}
                        </div>
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-1.5 pl-11 sm:pl-0">
                        {canUpdate && enrollment.status === "active" ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={working}
                            onClick={() => void enrollmentAction(enrollment, "/pause")}
                          >
                            Pause
                          </Button>
                        ) : null}
                        {canUpdate && enrollment.status === "paused" ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={working}
                            onClick={() => void enrollmentAction(enrollment, "/resume")}
                          >
                            Resume
                          </Button>
                        ) : null}
                        {canUpdate &&
                        (enrollment.status === "active" || enrollment.status === "paused") ? (
                          <>
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={working}
                              onClick={() =>
                                void enrollmentAction(enrollment, "/stop", { reason: "removed" })
                              }
                            >
                              Remove
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={working}
                              onClick={() =>
                                void enrollmentAction(enrollment, "/stop", {
                                  reason: "unsubscribed",
                                })
                              }
                            >
                              Unsubscribe
                            </Button>
                          </>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </>
        }
        side={
          <>
            <Card aria-labelledby="sequence-enrol-title">
              <CardHeader
                id="sequence-enrol-title"
                title="Add people"
                action={
                  <ActionLink
                    href="/app/people"
                    variant="outline"
                    className="h-8 px-3.5 text-[13px]"
                  >
                    Find people
                  </ActionLink>
                }
              />
              <div className="flex flex-col gap-3">
                <Field
                  label="Enrol a person"
                  htmlFor="enrol-person"
                  hint="Paste a person id from People. A picker lands with the shared person search."
                >
                  <TextField
                    id="enrol-person"
                    value={personId}
                    disabled={working || !access.can("create") || sequence.status !== "active"}
                    placeholder="person id"
                    onChange={(e) => setPersonId(e.currentTarget.value)}
                  />
                </Field>
                <div>
                  <Button
                    disabled={
                      working ||
                      !access.can("create") ||
                      personId.trim() === "" ||
                      sequence.status !== "active"
                    }
                    title={access.reason("create") ?? undefined}
                    onClick={() => void enroll()}
                  >
                    Enrol
                  </Button>
                </div>
                {sequence.status !== "active" ? (
                  <p className="rounded-[16px] bg-surface-2 px-3 py-2.5 text-[13px] text-ink-secondary">
                    Activate the sequence before enrolling anybody.
                  </p>
                ) : null}
              </div>
            </Card>
            <Card aria-labelledby="sequence-about-title">
              <CardHeader id="sequence-about-title" title="About" />
              <PropertyList
                items={[
                  {
                    label: "Status",
                    value: SEQUENCE_STATUS_LABELS[sequence.status] ?? sequence.status,
                  },
                  { label: "Steps", value: <span className="tabular-nums">{steps.length}</span> },
                  { label: "Stops on reply", value: sequence.exitOnReply ? "Yes" : "No" },
                  { label: "Stops on bounce", value: sequence.exitOnBounce ? "Yes" : "No" },
                  {
                    label: "Last enrolment",
                    value: formatSequenceTimestamp(sequence.lastEnrolledAt),
                  },
                  { label: "Created", value: new Date(sequence.createdAt).toLocaleDateString() },
                ]}
              />
            </Card>
          </>
        }
      />

      <ConfirmDialog
        open={confirmActivate}
        onOpenChange={setConfirmActivate}
        title="Activate this sequence?"
        description="Activating lets it send email to everybody you enrol, as its owner. It stops automatically when somebody replies, bounces or unsubscribes."
        confirmLabel="Activate"
        loading={working}
        onConfirm={() => void setStatus("active")}
      />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this sequence?"
        description="Every live enrollment stops first, so nobody receives another step. The history stays in the audit log."
        confirmLabel="Delete"
        danger
        loading={working}
        onConfirm={() => void remove()}
      />
    </div>
  )
}
