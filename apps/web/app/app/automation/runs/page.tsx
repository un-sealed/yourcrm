"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  Select,
  type DataTableColumn,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch, apiFetchRaw } from "@/lib/api-client"
import { Card, CardHeader, ListToolbar, PageHeader } from "@/components/page"
import {
  describeActionType,
  describeTrigger,
  formatRunTimestamp,
  RUN_STATUS_TONES,
  type WorkflowCatalogue,
  type WorkflowRun,
  type WorkflowRunDetail,
  type WorkflowRunsListResponse,
} from "../types"

/**
 * Workspace-wide run history (spec 25 route `/app/automation/runs`).
 * Every run records why it ended the way it did — including "the owner
 * could not do this" and "the cascade got too deep".
 */
export default function AutomationRunsPage() {
  const [rows, setRows] = useState<WorkflowRun[]>([])
  const [catalogue, setCatalogue] = useState<WorkflowCatalogue | null>(null)
  const [status, setStatus] = useState("")
  const [selected, setSelected] = useState<WorkflowRunDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({ limit: "50" })
      if (status !== "") qs.set("status", status)
      const res = await apiFetchRaw<WorkflowRunsListResponse>(
        `/api/v1/automation/runs?${qs.toString()}`,
      )
      setRows(res.data)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load run history.")
    } finally {
      setLoading(false)
    }
  }, [status])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    apiFetch<WorkflowCatalogue>("/api/v1/automation/catalogue")
      .then(setCatalogue)
      .catch(() => {
        // Only for the names of the triggers; the history works without it.
      })
  }, [])

  const open = useCallback(async (runId: string) => {
    try {
      setSelected(await apiFetch<WorkflowRunDetail>(`/api/v1/automation/runs/${runId}`))
    } catch {
      setSelected(null)
    }
  }, [])

  // On a phone the steps open below the whole list, where nobody would see them.
  const stepsRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (selected !== null) stepsRef.current?.scrollIntoView({ block: "nearest" })
  }, [selected])

  const columns = useMemo<DataTableColumn<WorkflowRun>[]>(
    () => [
      {
        id: "status",
        header: "Status",
        accessor: (row) => (
          <Badge tone={RUN_STATUS_TONES[row.status] ?? "secondary"}>{row.status}</Badge>
        ),
      },
      {
        id: "trigger",
        header: "Trigger",
        accessor: (row) => (
          <span className="font-semibold text-ink-primary">
            {describeTrigger(row.triggerEvent, catalogue).label}
          </span>
        ),
      },
      {
        id: "record",
        header: "Record",
        accessor: (row) =>
          row.entityId !== null ? (
            <span className="font-mono text-[12px] text-ink-secondary">{row.entityId}</span>
          ) : (
            <span className="text-ink-muted">—</span>
          ),
      },
      {
        id: "depth",
        header: "Depth",
        accessor: (row) => <span className="tabular-nums text-ink-secondary">{row.depth}</span>,
      },
      {
        id: "started",
        header: "Started",
        accessor: (row) => (
          <span className="tabular-nums text-ink-secondary">
            {formatRunTimestamp(row.startedAt)}
          </span>
        ),
      },
      {
        id: "workflow",
        header: "Automation",
        accessor: (row) => (
          <Link
            href={`/app/automation/${row.workflowId}`}
            className="font-semibold text-ink-primary hover:underline"
          >
            Open
          </Link>
        ),
      },
      {
        id: "steps",
        header: "",
        accessor: (row) => (
          <Button variant="ghost" size="sm" onClick={() => void open(row.id)}>
            Steps
          </Button>
        ),
      },
    ],
    [catalogue, open],
  )

  const header = (
    <PageHeader
      back={{ href: "/app/automation", label: "Automations" }}
      eyebrow="Automate & AI"
      title="Automation runs"
      description="One row per triggering event. A redelivered event reuses its run rather than acting twice."
    />
  )

  if (error !== null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        {header}
        <Card>
          <ErrorState message={error} onRetry={() => void load()} />
        </Card>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-[1440px]">
      {header}

      <ListToolbar
        search={
          <Select
            className="h-11 rounded-pill border-0 bg-surface-2 pl-4 text-[13px] font-semibold"
            aria-label="Filter by run status"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            options={[
              { value: "", label: "Any status" },
              { value: "queued", label: "Queued" },
              { value: "running", label: "Running" },
              { value: "succeeded", label: "Succeeded" },
              { value: "failed", label: "Failed" },
              { value: "skipped", label: "Skipped" },
            ]}
          />
        }
      />

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className={selected === null ? "min-w-0 xl:col-span-2" : "min-w-0"}>
          {!loading && rows.length === 0 ? (
            <Card>
              <EmptyState
                title="No runs yet"
                description="Runs appear here as soon as an enabled automation reacts to an event."
              />
            </Card>
          ) : (
            <DataTable
              rows={rows}
              columns={columns}
              getRowId={(row) => row.id}
              selectable={false}
              loading={loading}
              ariaLabel="Automation runs"
              empty="No runs match that filter."
            />
          )}
        </div>

        {selected !== null ? (
          // The margins keep it clear of the top bar and the menu at the bottom.
          <div ref={stepsRef} className="min-w-0 scroll-mb-28 scroll-mt-24">
            <Card aria-labelledby="run-steps-title">
              <CardHeader
                id="run-steps-title"
                title={`Steps for run ${selected.id}`}
                className="[&_h2]:break-all"
                action={
                  <Button variant="ghost" size="sm" onClick={() => setSelected(null)}>
                    Close
                  </Button>
                }
              />
              {selected.error !== null ? (
                <p className="mb-3 rounded-[16px] bg-bad-soft px-4 py-3 text-sm text-bad">
                  {selected.error}
                </p>
              ) : null}
              <ol className="flex flex-col gap-2">
                {selected.steps.length === 0 ? (
                  <li className="rounded-[16px] bg-surface-2 p-4 text-sm text-ink-muted">
                    No steps ran.
                  </li>
                ) : (
                  selected.steps.map((step) => (
                    <li
                      key={step.id}
                      className="flex flex-col gap-2 rounded-[16px] bg-surface-2 p-3.5 text-sm"
                    >
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-surface-1 text-[12px] font-semibold tabular-nums text-ink-primary">
                          {step.stepIndex + 1}
                        </span>
                        <span className="min-w-0 flex-1 font-semibold text-ink-primary">
                          {describeActionType(step.actionType)}
                        </span>
                        <Badge tone={RUN_STATUS_TONES[step.status] ?? "secondary"}>
                          {step.status}
                        </Badge>
                      </div>
                      {step.error !== null ? (
                        <p className="text-[13px] text-bad">{step.error}</p>
                      ) : null}
                    </li>
                  ))
                )}
              </ol>
            </Card>
          </div>
        ) : null}
      </div>
    </div>
  )
}
