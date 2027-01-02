"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  Badge,
  Button,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  Select,
  type DataTableColumn,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch, apiFetchRaw } from "@/lib/api-client"
import { useWorkspaceAccess } from "@/lib/use-me"
import {
  ActionLink,
  Card,
  ListToolbar,
  Monogram,
  PAGE_ICONS,
  PageHeader,
  SearchInput,
} from "@/components/page"
import {
  describeTrigger,
  describeWorkflow,
  formatRunTimestamp,
  type Workflow,
  type WorkflowCatalogue,
  type WorkflowsListResponse,
} from "./types"

/**
 * Workflow list: search, status filter, enable/disable, bulk delete, plus
 * the loading, empty and error states every page owes the user.
 */
export default function AutomationListPage() {
  const access = useWorkspaceAccess()
  const canCreate = access.can("create")
  const canDelete = access.can("delete")
  // Enabling needs run_automation (admin); disabling only needs update.
  const canEnable = access.can("run_automation")
  const canDisable = access.can("update")
  const [rows, setRows] = useState<Workflow[]>([])
  const [catalogue, setCatalogue] = useState<WorkflowCatalogue | null>(null)
  const [pagination, setPagination] = useState<{ nextCursor: string | null; limit: number }>({
    nextCursor: null,
    limit: 25,
  })
  const [cursor, setCursor] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const [status, setStatus] = useState("")
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [working, setWorking] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({ limit: "25" })
      if (cursor) qs.set("cursor", cursor)
      if (search.trim() !== "") qs.set("query", search.trim())
      if (status !== "") qs.set("status", status)
      const res = await apiFetchRaw<WorkflowsListResponse>(`/api/v1/automation?${qs.toString()}`)
      setRows(res.data)
      setPagination(res.pagination)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load automations.")
    } finally {
      setLoading(false)
    }
  }, [cursor, search, status])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    apiFetch<WorkflowCatalogue>("/api/v1/automation/catalogue")
      .then(setCatalogue)
      .catch(() => {
        // The catalogue only prettifies trigger labels; the list works without it.
      })
  }, [])

  const toggle = useCallback(
    async (workflow: Workflow) => {
      setWorking(true)
      setActionError(null)
      try {
        const verb = workflow.status === "enabled" ? "disable" : "enable"
        await apiFetch<Workflow>(`/api/v1/automation/${workflow.id}/${verb}`, {
          method: "POST",
          body: {},
        })
        await load()
      } catch (err) {
        setActionError(
          err instanceof ApiError
            ? err.code === "FORBIDDEN"
              ? "Enabling an automation needs the automation-admin permission."
              : err.message
            : "Could not change that automation.",
        )
      } finally {
        setWorking(false)
      }
    },
    [load],
  )

  const columns = useMemo<DataTableColumn<Workflow>[]>(
    () => [
      {
        id: "name",
        header: "Automation",
        accessor: (row) => (
          <Link
            href={`/app/automation/${row.id}`}
            className="group inline-flex items-center gap-3 font-semibold text-ink-primary"
          >
            <Monogram name={row.name} size="sm" />
            <span className="group-hover:underline">{row.name}</span>
          </Link>
        ),
      },
      {
        id: "definition",
        header: "Does",
        accessor: (row) => (
          <span className="flex flex-wrap items-center gap-2 text-ink-secondary">
            {describeWorkflow(row, catalogue)}
            {describeTrigger(row.triggerEvent, catalogue).available ? null : (
              <Badge tone="warning">Not available</Badge>
            )}
          </span>
        ),
      },
      {
        id: "status",
        header: "Status",
        accessor: (row) => (
          <Badge tone={row.status === "enabled" ? "success" : "secondary"}>{row.status}</Badge>
        ),
      },
      {
        id: "lastRun",
        header: "Last run",
        accessor: (row) => (
          <span className="tabular-nums text-ink-secondary">
            {formatRunTimestamp(row.lastRunAt)}
          </span>
        ),
      },
      {
        id: "toggle",
        header: "",
        accessor: (row) =>
          (row.status === "enabled" ? canDisable : canEnable) ? (
            <Button
              variant="outline"
              size="sm"
              disabled={working}
              onClick={() => void toggle(row)}
              aria-label={`${row.status === "enabled" ? "Disable" : "Enable"} ${row.name}`}
            >
              {row.status === "enabled" ? "Disable" : "Enable"}
            </Button>
          ) : null,
      },
    ],
    [canDisable, canEnable, catalogue, toggle, working],
  )

  const removeSelected = async () => {
    setWorking(true)
    setActionError(null)
    try {
      for (const id of selectedIds) {
        await apiFetch(`/api/v1/automation/${id}`, { method: "DELETE" })
      }
      setSelectedIds([])
      setConfirmDelete(false)
      await load()
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Could not delete those automations.")
    } finally {
      setWorking(false)
    }
  }

  const header = (
    <PageHeader
      eyebrow="Automate & AI"
      title="Automation"
      description="React to what happens in the CRM — without writing code."
      actions={
        <>
          <ActionLink href="/app/automation/runs" variant="outline">
            Run history
          </ActionLink>
          {canCreate ? (
            <ActionLink href="/app/automation/new" icon={PAGE_ICONS.plus}>
              New automation
            </ActionLink>
          ) : null}
        </>
      }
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
          <SearchInput
            value={search}
            onChange={(value) => {
              setCursor(null)
              setSearch(value)
            }}
            placeholder="Search automations…"
            label="Search automations"
          />
        }
        extra={
          <>
            {canDelete && selectedIds.length > 0 ? (
              <Button variant="destructive" onClick={() => setConfirmDelete(true)}>
                Delete {selectedIds.length}
              </Button>
            ) : null}
            <Select
              className="h-11 w-auto min-w-[10rem] rounded-pill border-0 bg-surface-2 pl-4 text-[13px] font-semibold"
              aria-label="Filter by status"
              value={status}
              onChange={(e) => {
                setCursor(null)
                setStatus(e.target.value)
              }}
              options={[
                { value: "", label: "Any status" },
                { value: "enabled", label: "Enabled" },
                { value: "disabled", label: "Disabled" },
              ]}
            />
          </>
        }
      />

      {actionError !== null ? (
        <p role="alert" className="mb-4 rounded-[16px] bg-bad-soft px-4 py-3 text-sm text-bad">
          {actionError}
        </p>
      ) : null}

      {!loading && rows.length === 0 ? (
        <Card>
          <EmptyState
            title="No automations yet"
            description="Start with something small: when a person is created, create a follow-up task."
            action={
              canCreate ? (
                <ActionLink href="/app/automation/new" icon={PAGE_ICONS.plus}>
                  New automation
                </ActionLink>
              ) : undefined
            }
          />
        </Card>
      ) : (
        <DataTable
          rows={rows}
          columns={columns}
          getRowId={(row) => row.id}
          loading={loading}
          selectedIds={selectedIds}
          onSelectionChange={setSelectedIds}
          ariaLabel="Automations"
          empty="No automations match those filters."
        />
      )}

      {pagination.nextCursor !== null ? (
        <div className="mt-4 flex justify-center">
          <Button variant="outline" onClick={() => setCursor(pagination.nextCursor)}>
            Load more
          </Button>
        </div>
      ) : null}

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete these automations?"
        description="They stop running immediately. Deleted automations can be restored from the API."
        confirmLabel="Delete"
        danger
        loading={working}
        onConfirm={() => void removeSelected()}
      />
    </div>
  )
}
