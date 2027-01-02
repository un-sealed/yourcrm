"use client"

import { useCallback, useEffect, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import {
  Badge,
  Button,
  ConfirmDialog,
  DataTable,
  ErrorState,
  RecordHeader,
  Skeleton,
  type DataTableColumn,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch, apiFetchRaw } from "@/lib/api-client"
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
import {
  describeTrigger,
  formatRunTimestamp,
  RUN_STATUS_TONES,
  type Workflow,
  type WorkflowCatalogue,
  type WorkflowRun,
  type WorkflowRunsListResponse,
} from "../types"
import {
  isWorkflowDraftValid,
  toWorkflowPatch,
  WorkflowEditor,
  type WorkflowDraft,
} from "../workflow-editor"

const RUN_COLUMNS: DataTableColumn<WorkflowRun>[] = [
  {
    id: "status",
    header: "Status",
    accessor: (row) => (
      <Badge tone={RUN_STATUS_TONES[row.status] ?? "secondary"}>{row.status}</Badge>
    ),
  },
  {
    id: "started",
    header: "Started",
    accessor: (row) => (
      <span className="tabular-nums text-ink-secondary">{formatRunTimestamp(row.startedAt)}</span>
    ),
  },
  {
    id: "error",
    header: "Detail",
    accessor: (row) =>
      row.error !== null ? (
        // A whole sentence, and the cells of a table do not wrap by themselves.
        <span className="block w-64 whitespace-normal text-bad">{row.error}</span>
      ) : (
        <span className="text-ink-muted">—</span>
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
    header: "Cascade depth",
    accessor: (row) => <span className="tabular-nums text-ink-secondary">{row.depth}</span>,
  },
]

/** Automation detail: edit the definition, enable/disable, test, see runs. */
export default function AutomationDetailPage() {
  const params = useParams<{ id: string }>()
  const id = params.id
  const router = useRouter()
  const access = useWorkspaceAccess()
  const canUpdate = access.can("update")
  const canDelete = access.can("delete")
  // Enabling and test runs need run_automation (admin); disabling only update.
  const canRunAutomation = access.can("run_automation")
  const [workflow, setWorkflow] = useState<Workflow | null>(null)
  const [draft, setDraft] = useState<WorkflowDraft | null>(null)
  const [catalogue, setCatalogue] = useState<WorkflowCatalogue | null>(null)
  const [runs, setRuns] = useState<WorkflowRun[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const found = await apiFetch<Workflow>(`/api/v1/automation/${id}`)
      setWorkflow(found)
      setDraft({
        name: found.name,
        description: found.description ?? "",
        triggerEvent: found.triggerEvent,
        conditions: found.conditions,
        actions: found.actions ?? [],
      })
      const history = await apiFetchRaw<WorkflowRunsListResponse>(`/api/v1/automation/${id}/runs`)
      setRuns(history.data)
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.code === "NOT_FOUND"
            ? "That automation no longer exists."
            : err.message
          : "Could not load that automation.",
      )
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    apiFetch<WorkflowCatalogue>("/api/v1/automation/catalogue")
      .then(setCatalogue)
      .catch(() => {
        // Labels only; the editor still works with raw event names.
      })
  }, [])

  const call = async (run: () => Promise<void>, forbidden: string) => {
    setWorking(true)
    setActionError(null)
    setNotice(null)
    try {
      await run()
    } catch (err) {
      setActionError(
        err instanceof ApiError
          ? err.code === "FORBIDDEN"
            ? forbidden
            : err.message
          : "That did not work.",
      )
    } finally {
      setWorking(false)
    }
  }

  const save = () =>
    call(async () => {
      if (draft === null || workflow === null) return
      await apiFetch<Workflow>(`/api/v1/automation/${id}`, {
        method: "PATCH",
        body: toWorkflowPatch(draft, workflow),
      })
      setNotice("Saved.")
      await load()
    }, "Only its owner or an admin can change what this automation does. You can still change its name and description.")

  const toggle = () =>
    call(async () => {
      const verb = workflow?.status === "enabled" ? "disable" : "enable"
      await apiFetch<Workflow>(`/api/v1/automation/${id}/${verb}`, { method: "POST", body: {} })
      await load()
    }, "Enabling an automation needs the automation-admin permission.")

  const testRun = () =>
    call(async () => {
      await apiFetch(`/api/v1/automation/${id}/run`, { method: "POST", body: {} })
      setNotice("Test run queued — it appears in the run history below.")
      await load()
    }, "Running an automation needs the automation-admin permission.")

  const remove = () =>
    call(async () => {
      await apiFetch(`/api/v1/automation/${id}`, { method: "DELETE" })
      router.push("/app/automation")
    }, "You do not have permission to delete automations.")

  if (error !== null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        <BackLink href="/app/automation" label="Automations" className="mb-4" />
        <Card>
          <ErrorState message={error} onRetry={() => void load()} />
        </Card>
      </div>
    )
  }

  if (loading || workflow === null || draft === null) {
    return (
      <div
        className="mx-auto flex max-w-[1440px] flex-col gap-4"
        aria-busy="true"
        aria-label="Loading automation"
      >
        <Skeleton className="h-8 w-36 rounded-pill" />
        <Skeleton className="h-[200px] w-full rounded-card" />
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <div className="flex flex-col gap-4">
            <Skeleton className="h-[180px] rounded-card" />
            <Skeleton className="h-[140px] rounded-card" />
            <Skeleton className="h-[220px] rounded-card" />
          </div>
          <Skeleton className="h-[260px] rounded-card" />
        </div>
      </div>
    )
  }

  const enabled = workflow.status === "enabled"
  const trigger = describeTrigger(workflow.triggerEvent, catalogue)

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/automation" label="Automations" className="mb-4" />

      <RecordHero
        name={workflow.name}
        actions={
          <>
            {canRunAutomation ? (
              <QuickAction
                label="Test run"
                icon={ICONS.play}
                onClick={() => {
                  if (!working) void testRun()
                }}
              />
            ) : null}
            {(enabled ? canUpdate : canRunAutomation) ? (
              <QuickAction
                label={enabled ? "Disable" : "Enable"}
                icon={enabled ? ICONS.pause : ICONS.power}
                tone="plain"
                onClick={() => {
                  if (!working) void toggle()
                }}
              />
            ) : null}
            <span className="ml-auto" />
            {canDelete ? (
              <QuickAction
                label="Delete"
                icon={PAGE_ICONS.trash}
                tone="danger"
                onClick={() => {
                  if (!working) setConfirmDelete(true)
                }}
              />
            ) : null}
          </>
        }
      >
        <RecordHeader
          title={workflow.name}
          subtitle={`Runs as its owner. Last run ${formatRunTimestamp(workflow.lastRunAt)}.`}
          status={{ label: workflow.status, tone: enabled ? "success" : "secondary" }}
        />
      </RecordHero>

      {actionError !== null ? (
        <p role="alert" className="mb-4 rounded-[16px] bg-bad-soft px-4 py-3 text-sm text-bad">
          {actionError}
        </p>
      ) : null}
      {notice !== null ? (
        <p
          role="status"
          className="mb-4 rounded-[16px] bg-surface-1 px-4 py-3 text-sm text-ink-secondary shadow-card"
        >
          {notice}
        </p>
      ) : null}

      <DetailGrid
        main={
          <>
            <div>
              <WorkflowEditor
                draft={draft}
                catalogue={catalogue}
                disabled={working || !canUpdate}
                onChange={setDraft}
              />
              {canUpdate ? (
                <FormActions>
                  <Button
                    disabled={working || !isWorkflowDraftValid(draft, catalogue, workflow)}
                    onClick={() => void save()}
                  >
                    {working ? "Saving…" : "Save changes"}
                  </Button>
                </FormActions>
              ) : null}
            </div>

            <Card aria-labelledby="recent-runs-title">
              <CardHeader
                id="recent-runs-title"
                title="Recent runs"
                subtitle="The latest events this automation reacted to."
              />
              <DataTable
                rows={runs}
                columns={RUN_COLUMNS}
                getRowId={(row) => row.id}
                selectable={false}
                ariaLabel="Recent runs"
                empty="This automation has not run yet."
              />
            </Card>
          </>
        }
        side={
          <Card aria-labelledby="about-title">
            <CardHeader id="about-title" title="About" />
            <PropertyList
              items={[
                { label: "Status", value: <span className="capitalize">{workflow.status}</span> },
                {
                  label: "Trigger",
                  value: trigger.available ? (
                    trigger.label
                  ) : (
                    <span className="flex flex-wrap items-center gap-2">
                      {trigger.label}
                      <Badge tone="warning">Not available</Badge>
                    </span>
                  ),
                },
                { label: "Last run", value: formatRunTimestamp(workflow.lastRunAt) },
                { label: "Created", value: new Date(workflow.createdAt).toLocaleDateString() },
                {
                  label: "Last updated",
                  value: new Date(workflow.updatedAt).toLocaleDateString(),
                },
              ]}
            />
          </Card>
        }
      />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this automation?"
        description="It stops running immediately."
        confirmLabel="Delete"
        danger
        loading={working}
        onConfirm={() => void remove()}
      />
    </div>
  )
}

const ICONS = {
  play: <path d="M7 4.5v15l12-7.5z" />,
  pause: <path d="M9 5v14M15 5v14" />,
  power: <path d="M12 3v9M6.4 6.4a8 8 0 1 0 11.2 0" />,
}
