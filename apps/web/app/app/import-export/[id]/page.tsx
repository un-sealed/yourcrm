"use client"

import { RequireWorkspaceAccess } from "@/components/access-gate"
import { useCallback, useEffect, useState } from "react"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import {
  Badge,
  Button,
  ConfirmDialog,
  ErrorState,
  Field,
  RecordHeader,
  Select,
  Skeleton,
  Tabs,
  TextArea,
  TextField,
  Timeline,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch } from "@/lib/api-client"
import {
  BackLink,
  Card,
  CardHeader,
  DetailGrid,
  PAGE_ICONS,
  PropertyList,
  QuickAction,
} from "@/components/page"
import { JobKindTile, JobProgress, jobStatusTone } from "../_components/job-ui"

const RESTORE_ICON = <path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5" />

type Job = {
  id: string
  workspaceId: string
  objectType: string
  status: string
  mode?: string
  format: string
  fileName: string | null
  totalRows: number | null
  processedRows?: number | null
  succeededRows?: number | null
  failedRows?: number | null
  skippedRows?: number | null
  createdAt: string
  updatedAt: string
}

const IMPORT_STATUS_OPTIONS = [
  { value: "pending", label: "Pending" },
  { value: "validating", label: "Validating" },
  { value: "validated", label: "Validated" },
  { value: "running", label: "Running" },
  { value: "completed", label: "Completed" },
  { value: "failed", label: "Failed" },
  { value: "canceled", label: "Canceled" },
]

const EXPORT_STATUS_OPTIONS = [
  { value: "pending", label: "Pending" },
  { value: "running", label: "Running" },
  { value: "completed", label: "Completed" },
  { value: "failed", label: "Failed" },
  { value: "canceled", label: "Canceled" },
]

/**
 * Import/export job detail (spec §4 detail): hero with the job-kind tile and
 * quick actions, tabbed edit/activity card, and a side column with row
 * progress and the job's properties.
 */
/** Owner/admin only — every endpoint behind this page requires `admin`. */
export default function ImportExportDetailPage() {
  return (
    <RequireWorkspaceAccess action="admin" title="Import / Export" eyebrow="Settings">
      <ImportExportDetailContent />
    </RequireWorkspaceAccess>
  )
}

function ImportExportDetailContent() {
  const params = useParams<{ id: string }>()
  const searchParams = useSearchParams()
  const router = useRouter()
  const id = params.id
  const kind = searchParams.get("kind") === "export" ? "export" : "import"
  const base = kind === "export" ? "exports" : "imports"
  const [job, setJob] = useState<Job | null>(null)
  const [tab, setTab] = useState("overview")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState("pending")
  const [fileName, setFileName] = useState("")
  const [csvText, setCsvText] = useState("")
  const [preview, setPreview] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await apiFetch<Job>(`/api/v1/import-export/${base}/${id}`)
      setJob(data)
      setStatus(data.status)
      setFileName(data.fileName ?? "")
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load this job.")
    } finally {
      setLoading(false)
    }
  }, [base, id])

  useEffect(() => {
    void load()
  }, [load])

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      const updated = await apiFetch<Job>(`/api/v1/import-export/${base}/${id}`, {
        method: "PATCH",
        body: {
          status,
          fileName: fileName.trim() === "" ? null : fileName.trim(),
        },
      })
      setJob(updated)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Update failed.")
    } finally {
      setSaving(false)
    }
  }

  const dryRun = async () => {
    if (kind !== "import" || csvText.trim() === "") return
    setSaving(true)
    try {
      const result = await apiFetch<{
        totalRows: number
        validRows: number
        invalidRows: number
      }>(`/api/v1/import-export/imports/${id}/dry-run`, {
        method: "POST",
        body: { csvText },
      })
      setPreview(
        `${result.totalRows} rows: ${result.validRows} valid, ${result.invalidRows} invalid.`,
      )
    } catch (err) {
      setPreview(err instanceof ApiError ? err.message : "Dry-run failed.")
    } finally {
      setSaving(false)
    }
  }

  const remove = async () => {
    try {
      await apiFetch(`/api/v1/import-export/${base}/${id}`, { method: "DELETE" })
      router.push("/app/import-export")
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Delete failed.")
    }
  }

  const restore = async () => {
    try {
      const restored = await apiFetch<Job>(`/api/v1/import-export/${base}/${id}/restore`, {
        method: "POST",
      })
      setJob(restored)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Restore failed.")
    }
  }

  if (loading) {
    return (
      <div
        className="mx-auto flex max-w-[1440px] flex-col gap-4"
        aria-busy="true"
        aria-label="Loading job"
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

  if (error !== null || job === null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        <BackLink href="/app/import-export" label="Import / Export" className="mb-4" />
        <Card>
          <ErrorState message={error ?? "This job does not exist."} onRetry={() => void load()} />
        </Card>
      </div>
    )
  }

  const statusOptions = kind === "export" ? EXPORT_STATUS_OPTIONS : IMPORT_STATUS_OPTIONS
  const total = job.totalRows ?? 0
  const done = (job.succeededRows ?? 0) + (job.failedRows ?? 0) + (job.skippedRows ?? 0)
  const processedPct = total === 0 ? 0 : Math.round((Math.min(done, total) / total) * 100)

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/import-export" label="Import / Export" className="mb-4" />

      <Card className="mb-4">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
          <JobKindTile kind={kind} size="lg" />
          <div className="min-w-0 flex-1">
            <RecordHeader
              title={`${kind === "export" ? "Export" : "Import"} · ${job.objectType}`}
              subtitle={job.fileName ?? "No file attached"}
              status={{ label: job.status, tone: jobStatusTone(job.status) }}
              owner={undefined}
            />
          </div>
        </div>
        <div className="mt-5 flex flex-wrap gap-1 border-t border-border pt-4">
          <QuickAction
            label="Restore"
            icon={RESTORE_ICON}
            tone="plain"
            onClick={() => void restore()}
          />
          <span className="ml-auto" />
          <QuickAction
            label="Delete"
            icon={PAGE_ICONS.trash}
            tone="danger"
            onClick={() => setConfirmDelete(true)}
          />
        </div>
      </Card>

      <DetailGrid
        main={
          <Card>
            <Tabs
              value={tab}
              onValueChange={setTab}
              ariaLabel="Job sections"
              items={[
                {
                  value: "overview",
                  label: "Overview",
                  content: (
                    <div className="flex flex-col gap-6 pt-1">
                      <form onSubmit={save} aria-label="Edit job" className="flex flex-col gap-4">
                        <div className="grid gap-4 sm:grid-cols-2">
                          <Field label="File name" htmlFor="job-file">
                            <TextField
                              id="job-file"
                              value={fileName}
                              onChange={(e) => setFileName(e.currentTarget.value)}
                            />
                          </Field>
                          <Field label="Status" htmlFor="job-status">
                            <Select
                              id="job-status"
                              value={status}
                              onChange={(e) => setStatus(e.currentTarget.value)}
                              options={statusOptions}
                            />
                          </Field>
                        </div>
                        <div>
                          <Button type="submit" disabled={saving}>
                            {saving ? "Saving…" : "Save changes"}
                          </Button>
                        </div>
                      </form>
                      {kind === "import" ? (
                        <section
                          aria-labelledby="dry-run-title"
                          className="flex flex-col gap-3 rounded-[16px] bg-surface-2 p-4"
                        >
                          <div>
                            <h3
                              id="dry-run-title"
                              className="text-[15px] font-semibold text-ink-primary"
                            >
                              Dry-run preview
                            </h3>
                            <p className="mt-0.5 text-[13px] text-ink-muted">
                              Paste CSV to validate it against this job without writing records.
                            </p>
                          </div>
                          <TextArea
                            value={csvText}
                            onChange={(e) => setCsvText(e.currentTarget.value)}
                            aria-label="CSV text for dry-run preview"
                            rows={4}
                            placeholder="first_name,last_name&#10;Ada,Lovelace"
                            className="font-mono text-[13px]"
                          />
                          <div className="flex flex-wrap items-center gap-3">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={saving || csvText.trim() === ""}
                              onClick={() => void dryRun()}
                            >
                              {saving ? "Running…" : "Run dry-run"}
                            </Button>
                            {preview !== null ? (
                              <p className="text-sm text-ink-primary" role="status">
                                {preview}
                              </p>
                            ) : null}
                          </div>
                        </section>
                      ) : (
                        <section className="rounded-[16px] bg-surface-2 p-4">
                          <h3 className="text-[15px] font-semibold text-ink-primary">
                            Permission-aware export
                          </h3>
                          <p className="mt-0.5 text-[13px] text-ink-secondary">
                            This export only includes records visible to its creator.
                          </p>
                        </section>
                      )}
                    </div>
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
                            timestamp: new Date(job.createdAt).toLocaleString(),
                            dateTime: job.createdAt,
                            body: `Job created (${job.format}).`,
                          },
                          {
                            id: "updated",
                            actor: "System",
                            timestamp: new Date(job.updatedAt).toLocaleString(),
                            dateTime: job.updatedAt,
                            body: `Job last updated (status: ${job.status}).`,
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
            <Card aria-labelledby="progress-title">
              <CardHeader
                id="progress-title"
                title="Progress"
                action={<Badge tone={jobStatusTone(job.status)}>{job.status}</Badge>}
              />
              <p className="text-[34px] font-light leading-none tracking-[-0.03em] text-ink-primary">
                {processedPct}%
              </p>
              <p className="mb-4 mt-1.5 text-[13px] text-ink-muted">of rows processed</p>
              <JobProgress
                size="lg"
                total={job.totalRows}
                succeeded={job.succeededRows}
                failed={job.failedRows}
                skipped={job.skippedRows}
                caption={
                  <>
                    {job.succeededRows ?? 0}/{job.totalRows ?? 0} ok
                    {(job.failedRows ?? 0) > 0 ? `, ${job.failedRows} failed` : ""}
                    {(job.skippedRows ?? 0) > 0 ? `, ${job.skippedRows} skipped` : ""}
                  </>
                }
              />
              {kind === "import" ? (
                <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-ink-secondary">
                  <li className="flex items-center gap-1.5">
                    <span aria-hidden="true" className="h-2 w-2 rounded-full bg-brand" />
                    Succeeded
                  </li>
                  <li className="flex items-center gap-1.5">
                    <span aria-hidden="true" className="h-2 w-2 rounded-full bg-bad" />
                    Failed
                  </li>
                  <li className="flex items-center gap-1.5">
                    <span aria-hidden="true" className="h-2 w-2 rounded-full bg-border-strong" />
                    Skipped
                  </li>
                </ul>
              ) : null}
            </Card>
            <Card aria-labelledby="properties-title">
              <CardHeader id="properties-title" title="Properties" />
              <PropertyList
                items={[
                  { label: "Object", value: <span className="capitalize">{job.objectType}</span> },
                  { label: "Format", value: <Badge tone="secondary">{job.format} (P0)</Badge> },
                  ...(job.mode
                    ? [{ label: "Mode", value: <span className="capitalize">{job.mode}</span> }]
                    : []),
                  {
                    label: "Rows",
                    value: (
                      <span className="tabular-nums">
                        {job.succeededRows ?? 0}/{job.totalRows ?? 0} ok
                        {(job.failedRows ?? 0) > 0 ? `, ${job.failedRows} failed` : ""}
                        {(job.skippedRows ?? 0) > 0 ? `, ${job.skippedRows} skipped` : ""}
                      </span>
                    ),
                  },
                  { label: "Created", value: new Date(job.createdAt).toLocaleDateString() },
                  { label: "Last updated", value: new Date(job.updatedAt).toLocaleDateString() },
                ]}
              />
            </Card>
          </>
        }
      />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete this ${kind} job?`}
        description="The job moves to trash and can be restored."
        confirmLabel="Delete"
        danger
        onConfirm={() => void remove()}
      />
    </div>
  )
}
