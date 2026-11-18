"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import {
  Badge,
  Button,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  RecordHeader,
  Skeleton,
  Tabs,
  emptyFilterTree,
  toast,
  type DataTableColumn,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch } from "@/lib/api-client"
import { useWorkspaceAccess } from "@/lib/use-me"
import {
  BackLink,
  Card,
  CardHeader,
  DetailGrid,
  FormActions,
  PAGE_ICONS,
  PropertyList,
  QuickAction,
  RecordHero,
} from "@/components/page"
import { ReportBuilder, draftToBody, emptyDraft, type ReportDraft } from "../report-builder"
import {
  describeReport,
  formatCell,
  type Report,
  type ReportObjectCatalogEntry,
  type ReportResult,
} from "../types"

type ResultRow = Record<string, unknown> & { __id: string }

const RUN_ICON = <path d="M7 4.5v15l12-7.5z" />

function toDraft(report: Report): ReportDraft {
  return {
    ...emptyDraft(report.objectType),
    name: report.name,
    description: report.description ?? "",
    visibility: report.visibility,
    filter: report.filter ?? emptyFilterTree(),
    groupBy: report.groupBy ?? "",
    aggregations: report.aggregations ?? [],
    columns: report.columns ?? [],
    sort: report.sort ?? [],
    rowLimit: report.rowLimit,
  }
}

/**
 * Report detail: run view (table output) plus the definition builder.
 * Charts are intentionally absent — dashboards owns visualisation.
 */
export default function ReportDetailPage() {
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const access = useWorkspaceAccess()
  const canUpdate = access.can("update")
  const canDelete = access.can("delete")
  const id = params.id
  const [report, setReport] = useState<Report | null>(null)
  const [catalogue, setCatalogue] = useState<ReportObjectCatalogEntry[]>([])
  const [draft, setDraft] = useState<ReportDraft>(() => emptyDraft())
  const [result, setResult] = useState<ReportResult | null>(null)
  const [tab, setTab] = useState("results")
  const [loading, setLoading] = useState(true)
  const [running, setRunning] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [runError, setRunError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await apiFetch<Report>(`/api/v1/reports/${id}`)
      setReport(data)
      setDraft(toDraft(data))
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load this report.")
    } finally {
      setLoading(false)
    }
  }, [id])

  const run = useCallback(async () => {
    setRunning(true)
    setRunError(null)
    try {
      setResult(
        await apiFetch<ReportResult>(`/api/v1/reports/${id}/run`, { method: "POST", body: {} }),
      )
    } catch (err) {
      setRunError(err instanceof ApiError ? err.message : "Could not run this report.")
    } finally {
      setRunning(false)
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    apiFetch<ReportObjectCatalogEntry[]>("/api/v1/reports/objects")
      .then(setCatalogue)
      .catch(() => {
        // Labels only; the builder still works with raw field names.
      })
  }, [])

  useEffect(() => {
    if (report !== null) void run()
  }, [report, run])

  const rows = useMemo<ResultRow[]>(
    () => (result?.rows ?? []).map((row, index) => ({ ...row, __id: String(index) })),
    [result],
  )

  const columns = useMemo<DataTableColumn<ResultRow>[]>(
    () =>
      (result?.columns ?? []).map((column) => ({
        id: column.key,
        header: column.label,
        align: column.role === "metric" ? ("right" as const) : ("left" as const),
        accessor: (row: ResultRow) => formatCell(row[column.key]),
      })),
    [result],
  )

  const save = async (event: React.FormEvent) => {
    event.preventDefault()
    setSaving(true)
    try {
      const updated = await apiFetch<Report>(`/api/v1/reports/${id}`, {
        method: "PATCH",
        body: draftToBody(draft),
      })
      setReport(updated)
      setDraft(toDraft(updated))
      toast({ title: "Report updated" })
      setTab("results")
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
      await apiFetch(`/api/v1/reports/${id}`, { method: "DELETE" })
      toast({ title: "Report deleted", description: "It can be restored from trash." })
      router.push("/app/reports")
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
        aria-label="Loading report"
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

  if (error !== null || report === null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        <BackLink href="/app/reports" label="Reports" className="mb-4" />
        <Card>
          <ErrorState
            message={error ?? "This report does not exist."}
            onRetry={() => void load()}
          />
        </Card>
      </div>
    )
  }

  const visibilityTone = report.visibility === "private" ? "secondary" : "success"

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/reports" label="Reports" className="mb-4" />

      <RecordHero
        name={report.name}
        actions={
          <>
            <QuickAction
              label={running ? "Running…" : "Run"}
              icon={RUN_ICON}
              onClick={() => {
                if (!running) void run()
              }}
            />
            {canUpdate ? (
              <QuickAction
                label="Edit"
                icon={PAGE_ICONS.edit}
                tone="plain"
                onClick={() => setTab("definition")}
              />
            ) : null}
            <span className="ml-auto" />
            {canDelete ? (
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
          title={report.name}
          subtitle={describeReport(report, catalogue)}
          status={{ label: report.visibility, tone: visibilityTone }}
        />
      </RecordHero>

      <DetailGrid
        main={
          <Card>
            <Tabs
              value={tab}
              onValueChange={setTab}
              ariaLabel="Report sections"
              items={[
                {
                  value: "results",
                  label: "Results",
                  content: (
                    <div className="flex flex-col gap-3 pt-2">
                      {runError !== null ? (
                        <ErrorState message={runError} onRetry={() => void run()} />
                      ) : (
                        <>
                          {result !== null ? (
                            <p className="inline-flex w-fit flex-wrap items-center gap-x-1 rounded-pill bg-surface-2 px-3 py-1.5 text-[12px] text-ink-secondary">
                              {result.scope === "own"
                                ? "Showing only records you can access."
                                : "Showing all records in this workspace."}
                              {result.truncated
                                ? ` Truncated to the first ${String(result.limit)} rows.`
                                : ""}
                            </p>
                          ) : null}
                          <DataTable
                            rows={rows}
                            columns={columns}
                            getRowId={(row) => row.__id}
                            ariaLabel={`${report.name} results`}
                            loading={running}
                            empty={
                              <EmptyState
                                title="No matching records"
                                description="Nothing you can access matches this report's filters."
                                action={
                                  canUpdate ? (
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      onClick={() => setTab("definition")}
                                    >
                                      Edit definition
                                    </Button>
                                  ) : undefined
                                }
                              />
                            }
                          />
                        </>
                      )}
                    </div>
                  ),
                },
                {
                  value: "definition",
                  label: "Definition",
                  content: (
                    <form onSubmit={save}>
                      <div className="-mx-5 mt-2 border-t border-border md:-mx-6">
                        <ReportBuilder
                          catalogue={catalogue}
                          value={draft}
                          onChange={setDraft}
                          lockObjectType
                        />
                      </div>
                      {canUpdate ? (
                        <FormActions>
                          <Button
                            type="button"
                            variant="ghost"
                            onClick={() => setDraft(toDraft(report))}
                          >
                            Reset
                          </Button>
                          <Button type="submit" disabled={saving}>
                            {saving ? "Saving…" : "Save changes"}
                          </Button>
                        </FormActions>
                      ) : null}
                    </form>
                  ),
                },
              ]}
            />
          </Card>
        }
        side={
          <Card aria-labelledby="report-about-title">
            <CardHeader id="report-about-title" title="About" />
            <PropertyList
              items={[
                { label: "Object", value: report.objectType },
                {
                  label: "Row limit",
                  value: <span className="tabular-nums">{report.rowLimit}</span>,
                },
                {
                  label: "Visibility",
                  value: <Badge tone={visibilityTone}>{report.visibility}</Badge>,
                },
                {
                  label: "Last run",
                  value:
                    report.lastRunAt === null
                      ? "Never"
                      : new Date(report.lastRunAt).toLocaleString(),
                },
                { label: "Created", value: new Date(report.createdAt).toLocaleString() },
                { label: "Updated", value: new Date(report.updatedAt).toLocaleString() },
              ]}
            />
          </Card>
        }
      />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${report.name}?`}
        description="The report moves to trash and can be restored."
        confirmLabel="Delete"
        danger
        onConfirm={() => void remove()}
      />
    </div>
  )
}
