"use client"

import { RequireWorkspaceAccess } from "@/components/access-gate"
import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  Badge,
  BulkBar,
  Button,
  CloseGlyph,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  Select,
  TextArea,
  TextField,
  cn,
  type DataTableColumn,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch, apiFetchRaw } from "@/lib/api-client"
import {
  Card,
  CardHeader,
  DetailGrid,
  ListToolbar,
  PageHeader,
  SearchInput,
} from "@/components/page"
import { JobKindTile, JobProgress, jobStatusTone } from "./_components/job-ui"

type ImportJob = {
  id: string
  workspaceId: string
  objectType: string
  status: string
  mode: string
  format: string
  fileName: string | null
  totalRows: number | null
  processedRows: number | null
  succeededRows: number | null
  failedRows: number | null
  skippedRows: number | null
  createdAt: string
  updatedAt: string
}

type ExportJob = {
  id: string
  workspaceId: string
  objectType: string
  status: string
  format: string
  fileName: string | null
  totalRows: number | null
  createdAt: string
  updatedAt: string
}

type ListResponse<T> = {
  data: T[]
  pagination: { nextCursor: string | null; limit: number }
}

type DryRunPreview = {
  totalRows: number
  validRows: number
  invalidRows: number
  missingColumns: string[]
  errors: { row: number; column: string | null; message: string }[]
}

const OBJECT_OPTIONS = [
  { value: "person", label: "People" },
  { value: "company", label: "Companies" },
  { value: "lead", label: "Leads" },
  { value: "deal", label: "Deals" },
]

const MODE_OPTIONS = [
  { value: "create", label: "Create" },
  { value: "update", label: "Update" },
  { value: "upsert", label: "Upsert" },
]

const FIELD_LABEL = "flex flex-col gap-1.5 text-[13px] font-medium text-ink-secondary"

function importColumns(): DataTableColumn<ImportJob>[] {
  return [
    {
      id: "object",
      header: "Object",
      sortable: true,
      accessor: (row) => (
        <Link
          href={`/app/import-export/${row.id}?kind=import`}
          className="group inline-flex items-center gap-3 font-semibold capitalize text-ink-primary"
        >
          <JobKindTile kind="import" />
          <span className="group-hover:underline">{row.objectType}</span>
        </Link>
      ),
    },
    {
      id: "file",
      header: "File",
      accessor: (row) =>
        row.fileName ? (
          <span className="text-ink-secondary">{row.fileName}</span>
        ) : (
          <span className="text-ink-muted">—</span>
        ),
    },
    {
      id: "mode",
      header: "Mode",
      accessor: (row) => <span className="capitalize text-ink-secondary">{row.mode}</span>,
    },
    {
      id: "status",
      header: "Status",
      accessor: (row) => <Badge tone={jobStatusTone(row.status)}>{row.status}</Badge>,
    },
    {
      id: "progress",
      header: "Rows",
      accessor: (row) => (
        <JobProgress
          total={row.totalRows}
          succeeded={row.succeededRows}
          failed={row.failedRows}
          skipped={row.skippedRows}
          caption={`${row.succeededRows ?? 0}/${row.totalRows ?? 0} ok${(row.failedRows ?? 0) > 0 ? `, ${row.failedRows} failed` : ""}`}
        />
      ),
    },
  ]
}

function exportColumns(): DataTableColumn<ExportJob>[] {
  return [
    {
      id: "object",
      header: "Object",
      sortable: true,
      accessor: (row) => (
        <Link
          href={`/app/import-export/${row.id}?kind=export`}
          className="group inline-flex items-center gap-3 font-semibold capitalize text-ink-primary"
        >
          <JobKindTile kind="export" />
          <span className="group-hover:underline">{row.objectType}</span>
        </Link>
      ),
    },
    {
      id: "file",
      header: "File",
      accessor: (row) =>
        row.fileName ? (
          <span className="text-ink-secondary">{row.fileName}</span>
        ) : (
          <span className="text-ink-muted">—</span>
        ),
    },
    {
      id: "status",
      header: "Status",
      accessor: (row) => <Badge tone={jobStatusTone(row.status)}>{row.status}</Badge>,
    },
    {
      id: "rows",
      header: "Rows",
      align: "right",
      accessor: (row) =>
        row.totalRows === null ? (
          <span className="text-ink-muted">—</span>
        ) : (
          <span className="tabular-nums text-ink-secondary">{row.totalRows}</span>
        ),
    },
    {
      id: "created",
      header: "Created",
      accessor: (row) => (
        <span className="tabular-nums text-ink-muted">
          {new Date(row.createdAt).toLocaleDateString()}
        </span>
      ),
    },
  ]
}

/** Owner/admin only — every endpoint behind this page requires `admin`. */
export default function ImportExportListPage() {
  return (
    <RequireWorkspaceAccess action="admin" title="Import / Export" eyebrow="Settings">
      <ImportExportListContent />
    </RequireWorkspaceAccess>
  )
}

function ImportExportListContent() {
  const [imports, setImports] = useState<ImportJob[]>([])
  const [exports, setExports] = useState<ExportJob[]>([])
  const [tab, setTab] = useState<"imports" | "exports">("imports")
  const [search, setSearch] = useState("")
  const [status, setStatus] = useState("")
  const [objectType, setObjectType] = useState("person")
  const [mode, setMode] = useState("create")
  const [fileName, setFileName] = useState("")
  const [exportObjectType, setExportObjectType] = useState("person")
  const [exportFileName, setExportFileName] = useState("")
  const [csvText, setCsvText] = useState("first_name,last_name\nAda,Lovelace\n")
  const [preview, setPreview] = useState<DryRunPreview | null>(null)
  const [previewJobId, setPreviewJobId] = useState<string | null>(null)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({ limit: "25" })
      if (search.trim() !== "") qs.set("query", search.trim())
      if (status !== "") qs.set("status", status)
      const [importRes, exportRes] = await Promise.all([
        apiFetchRaw<ListResponse<ImportJob>>(`/api/v1/import-export/imports?${qs.toString()}`),
        apiFetchRaw<ListResponse<ExportJob>>(`/api/v1/import-export/exports?${qs.toString()}`),
      ])
      setImports(importRes.data)
      setExports(exportRes.data)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load import/export jobs.")
    } finally {
      setLoading(false)
    }
  }, [search, status])

  useEffect(() => {
    void load()
  }, [load])

  const createImport = async (e: React.FormEvent) => {
    e.preventDefault()
    setWorking(true)
    try {
      await apiFetch<ImportJob>("/api/v1/import-export/imports", {
        method: "POST",
        body: {
          objectType,
          mode,
          ...(fileName.trim() === "" ? {} : { fileName: fileName.trim() }),
        },
      })
      setFileName("")
      await load()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not create the import job.")
    } finally {
      setWorking(false)
    }
  }

  const createExport = async (e: React.FormEvent) => {
    e.preventDefault()
    setWorking(true)
    try {
      await apiFetch<ExportJob>("/api/v1/import-export/exports", {
        method: "POST",
        body: {
          objectType: exportObjectType,
          ...(exportFileName.trim() === "" ? {} : { fileName: exportFileName.trim() }),
        },
      })
      setExportFileName("")
      await load()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not create the export job.")
    } finally {
      setWorking(false)
    }
  }

  const runDryRun = async (jobId: string) => {
    setWorking(true)
    try {
      const result = await apiFetch<DryRunPreview>(
        `/api/v1/import-export/imports/${jobId}/dry-run`,
        { method: "POST", body: { csvText } },
      )
      setPreview(result)
      setPreviewJobId(jobId)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Dry-run preview failed.")
    } finally {
      setWorking(false)
    }
  }

  const bulkDelete = async () => {
    setWorking(true)
    try {
      const base = tab === "imports" ? "imports" : "exports"
      for (const id of selectedIds) {
        await apiFetchRaw(`/api/v1/import-export/${base}/${id}`, { method: "DELETE" })
      }
      setSelectedIds([])
      setConfirmBulkDelete(false)
      await load()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Bulk delete failed.")
    } finally {
      setWorking(false)
    }
  }

  const importCols = useMemo(() => importColumns(), [])
  const exportCols = useMemo(() => exportColumns(), [])

  const tabButton = (value: "imports" | "exports", label: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={tab === value}
      onClick={() => {
        setTab(value)
        setSelectedIds([])
      }}
      className={cn(
        "inline-flex h-9 items-center rounded-pill px-4 text-[13px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong",
        tab === value
          ? "bg-brand text-surface-1"
          : "text-ink-secondary hover:bg-surface-1 hover:text-ink-primary",
      )}
    >
      {label}
    </button>
  )

  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader
        eyebrow="Settings"
        title="Import / Export"
        description="Move records in and out of Unsealed CRM as CSV, with a dry-run check before anything is written."
      />

      <DetailGrid
        main={
          <div>
            <ListToolbar
              search={
                <SearchInput
                  value={search}
                  onChange={setSearch}
                  placeholder="Search jobs…"
                  label="Search import/export jobs"
                />
              }
              views={
                <div
                  className="flex items-center gap-1 rounded-pill bg-surface-2 p-1"
                  role="tablist"
                  aria-label="Job type"
                >
                  {tabButton("imports", "Imports")}
                  {tabButton("exports", "Exports")}
                </div>
              }
              extra={
                <TextField
                  value={status}
                  onChange={(e) => setStatus(e.currentTarget.value)}
                  placeholder="Filter by status (e.g. pending)"
                  aria-label="Filter jobs by status"
                  className="h-11 w-full rounded-pill border-transparent bg-surface-2 sm:w-64"
                />
              }
            />

            {error !== null ? (
              <Card>
                <ErrorState message={error} onRetry={() => void load()} />
              </Card>
            ) : tab === "imports" ? (
              <DataTable
                rows={imports}
                columns={importCols}
                getRowId={(row) => row.id}
                selectable
                selectedIds={selectedIds}
                onSelectionChange={setSelectedIds}
                loading={loading}
                empty={
                  <EmptyState
                    title="No imports yet"
                    description="Create your first CSV import job to migrate records from a spreadsheet."
                    action={
                      <span className="text-sm text-ink-muted">
                        Use the New CSV import form to start an import.
                      </span>
                    }
                  />
                }
              />
            ) : (
              <DataTable
                rows={exports}
                columns={exportCols}
                getRowId={(row) => row.id}
                selectable
                selectedIds={selectedIds}
                onSelectionChange={setSelectedIds}
                loading={loading}
                empty={
                  <EmptyState
                    title="No exports yet"
                    description="Create your first CSV export job. Exports only include records you can see."
                  />
                }
              />
            )}
          </div>
        }
        side={
          <>
            <Card>
              <form
                onSubmit={createImport}
                aria-label="New CSV import"
                className="flex flex-col gap-3"
              >
                <CardHeader
                  title="New CSV import"
                  subtitle="Bring records in from a spreadsheet."
                  className="mb-2"
                  action={<JobKindTile kind="import" />}
                />
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
                  <label className={FIELD_LABEL}>
                    Object type
                    <Select
                      value={objectType}
                      onChange={(e) => setObjectType(e.currentTarget.value)}
                      options={OBJECT_OPTIONS}
                      aria-label="Import object type"
                    />
                  </label>
                  <label className={FIELD_LABEL}>
                    Mode
                    <Select
                      value={mode}
                      onChange={(e) => setMode(e.currentTarget.value)}
                      options={MODE_OPTIONS}
                      aria-label="Import mode"
                    />
                  </label>
                </div>
                <TextField
                  value={fileName}
                  onChange={(e) => setFileName(e.currentTarget.value)}
                  placeholder="people.csv (optional)"
                  aria-label="Import file name"
                />
                <div>
                  <Button type="submit" disabled={working}>
                    {working ? "Creating…" : "Create import job"}
                  </Button>
                </div>
              </form>
            </Card>

            <Card>
              <form
                onSubmit={createExport}
                aria-label="New CSV export"
                className="flex flex-col gap-3"
              >
                <CardHeader
                  title="New CSV export"
                  subtitle="Only records you can see are included."
                  className="mb-2"
                  action={<JobKindTile kind="export" />}
                />
                <label className={FIELD_LABEL}>
                  Object type
                  <Select
                    value={exportObjectType}
                    onChange={(e) => setExportObjectType(e.currentTarget.value)}
                    options={OBJECT_OPTIONS}
                    aria-label="Export object type"
                  />
                </label>
                <TextField
                  value={exportFileName}
                  onChange={(e) => setExportFileName(e.currentTarget.value)}
                  placeholder="people-export.csv (optional)"
                  aria-label="Export file name"
                />
                <div>
                  <Button type="submit" disabled={working}>
                    {working ? "Creating…" : "Create export job"}
                  </Button>
                </div>
              </form>
            </Card>

            <Card aria-labelledby="dry-run-title">
              <CardHeader
                id="dry-run-title"
                title="Dry-run validation preview (CSV)"
                subtitle="Only CSV is supported in P0."
                className="mb-3"
              />
              <TextArea
                value={csvText}
                onChange={(e) => setCsvText(e.currentTarget.value)}
                aria-label="CSV text for dry-run preview"
                rows={4}
                className="font-mono text-[13px]"
              />
              {imports.length > 0 ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  {imports.slice(0, 3).map((job) => (
                    <Button
                      key={job.id}
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={working}
                      onClick={() => void runDryRun(job.id)}
                    >
                      Preview {job.objectType} CSV
                    </Button>
                  ))}
                </div>
              ) : (
                <p className="mt-3 text-[13px] text-ink-muted">
                  Create an import job, then run the preview against it.
                </p>
              )}
              {preview !== null ? (
                <div className="mt-4 rounded-[16px] bg-surface-2 p-4 text-sm" role="status">
                  <p className="text-ink-primary">
                    <span className="font-semibold tabular-nums">{preview.totalRows}</span> rows:{" "}
                    <span className="font-semibold text-good tabular-nums">
                      {preview.validRows} valid
                    </span>
                    ,{" "}
                    <span
                      className={cn(
                        "font-semibold tabular-nums",
                        preview.invalidRows > 0 ? "text-bad" : "text-ink-secondary",
                      )}
                    >
                      {preview.invalidRows} invalid
                    </span>
                    {previewJobId ? (
                      <span className="text-ink-muted"> (job {previewJobId.slice(0, 8)}…)</span>
                    ) : null}
                    .
                  </p>
                  {preview.missingColumns.length > 0 ? (
                    <p className="mt-2 text-ink-secondary">
                      Missing columns: {preview.missingColumns.join(", ")}
                    </p>
                  ) : null}
                  {preview.errors.length > 0 ? (
                    <ul className="mt-2 flex flex-col gap-1 text-[13px] text-ink-secondary">
                      {preview.errors.slice(0, 5).map((e, i) => (
                        <li key={`${e.row}-${e.column ?? "?"}-${i}`} className="flex gap-2">
                          <span aria-hidden="true" className="text-bad">
                            <CloseGlyph />
                          </span>
                          <span>
                            Row {e.row}
                            {e.column ? ` (${e.column})` : ""}: {e.message}
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}
            </Card>
          </>
        }
      />

      <BulkBar selectedCount={selectedIds.length} onClear={() => setSelectedIds([])}>
        <Button
          type="button"
          variant="destructive"
          size="sm"
          onClick={() => setConfirmBulkDelete(true)}
        >
          Delete
        </Button>
      </BulkBar>

      <ConfirmDialog
        open={confirmBulkDelete}
        onOpenChange={setConfirmBulkDelete}
        title={`Delete ${selectedIds.length} ${tab}?`}
        description="They move to trash and can be restored from the record page."
        confirmLabel="Delete"
        danger
        loading={working}
        onConfirm={() => void bulkDelete()}
      />
    </div>
  )
}
