"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  Badge,
  BulkBar,
  Button,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  Field,
  Select,
  Skeleton,
  TextField,
  type DataTableColumn,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch, apiFetchRaw } from "@/lib/api-client"
import { useWorkspaceAccess } from "@/lib/use-me"
import {
  Card,
  CardHeader,
  Icon,
  ListToolbar,
  Monogram,
  PAGE_ICONS,
  PageHeader,
  SearchInput,
} from "@/components/page"

export type PipelineStage = {
  id: string
  pipelineId: string
  name: string
  color: string | null
  position: number
  probability: number
  isWon: boolean
  isLost: boolean
}

export type Pipeline = {
  id: string
  workspaceId: string
  name: string
  description: string | null
  ownerId: string | null
  status: string
  isDefault: boolean
  createdAt: string
  updatedAt: string
}

export type PipelineDetail = Pipeline & {
  stages: PipelineStage[]
}

export type PipelinesListResponse = {
  data: Pipeline[]
  pagination: { nextCursor: string | null; limit: number }
}

const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  { value: "active", label: "Active" },
  { value: "archived", label: "Archived" },
]

const SORT_OPTIONS = [
  { value: "desc", label: "Newest first" },
  { value: "asc", label: "Oldest first" },
]

function pipelineColumns(): DataTableColumn<Pipeline>[] {
  return [
    {
      id: "name",
      header: "Name",
      sortable: true,
      accessor: (row) => (
        <span className="flex items-center gap-2">
          <Link
            href={`/app/pipelines/${row.id}`}
            className="group inline-flex items-center gap-3 font-semibold text-ink-primary"
          >
            <Monogram name={row.name} size="sm" />
            <span className="group-hover:underline">{row.name}</span>
          </Link>
          {row.isDefault ? <Badge tone="secondary">Default</Badge> : null}
        </span>
      ),
    },
    {
      id: "status",
      header: "Status",
      accessor: (row) => (
        <Badge tone={row.status === "active" ? "success" : "secondary"}>{row.status}</Badge>
      ),
    },
    {
      id: "description",
      header: "Description",
      accessor: (row) =>
        row.description ? (
          <span className="line-clamp-1 text-ink-secondary">{row.description}</span>
        ) : (
          <span className="text-ink-muted">—</span>
        ),
    },
  ]
}

export default function PipelinesListPage() {
  const router = useRouter()
  const [rows, setRows] = useState<Pipeline[]>([])
  const [pagination, setPagination] = useState<{ nextCursor: string | null; limit: number }>({
    nextCursor: null,
    limit: 25,
  })
  const [cursor, setCursor] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const [status, setStatus] = useState("")
  const [order, setOrder] = useState("desc")
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false)
  const [bulkWorking, setBulkWorking] = useState(false)
  const [showCreate, setShowCreate] = useState(false)
  const [createName, setCreateName] = useState("")
  const [createError, setCreateError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  // Pipelines are workspace configuration: reading is open, every change is
  // owner/admin only on the server (pipelines/service.ts).
  const canConfigure = useWorkspaceAccess().can("admin")

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({ limit: "25", order })
      if (cursor) qs.set("cursor", cursor)
      if (search.trim() !== "") qs.set("query", search.trim())
      if (status !== "") qs.set("status", status)
      const res = await apiFetchRaw<PipelinesListResponse>(`/api/v1/pipelines?${qs.toString()}`)
      setRows(res.data)
      setPagination(res.pagination)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load pipelines.")
    } finally {
      setLoading(false)
    }
  }, [cursor, search, status, order])

  useEffect(() => {
    void load()
  }, [load])

  const inlineCommit = useCallback(
    async (rowId: string, patch: Partial<Pipeline>) => {
      try {
        const updated = await apiFetch<Pipeline>(`/api/v1/pipelines/${rowId}`, {
          method: "PATCH",
          body: patch,
        })
        setRows((prev) => prev.map((row) => (row.id === rowId ? updated : row)))
      } catch {
        void load()
      }
    },
    [load],
  )

  const columns = useMemo(() => pipelineColumns(), [])

  const bulkDelete = async () => {
    setBulkWorking(true)
    try {
      for (const id of selectedIds) {
        await apiFetchRaw(`/api/v1/pipelines/${id}`, { method: "DELETE" })
      }
      setSelectedIds([])
      setConfirmBulkDelete(false)
      await load()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Bulk delete failed.")
    } finally {
      setBulkWorking(false)
    }
  }

  const createPipeline = async (e: React.FormEvent) => {
    e.preventDefault()
    if (createName.trim() === "") {
      setCreateError("Name is required.")
      return
    }
    setCreateError(null)
    setCreating(true)
    try {
      const created = await apiFetch<Pipeline>("/api/v1/pipelines", {
        method: "POST",
        body: { name: createName.trim() },
      })
      router.push(`/app/pipelines/${created.id}`)
    } catch (err) {
      setCreateError(err instanceof ApiError ? err.message : "Could not create the pipeline.")
      setCreating(false)
    }
  }

  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader
        eyebrow="Sales"
        title="Pipelines"
        description="The stages your deals move through, with their win probabilities."
        actions={
          canConfigure ? (
            <Button
              type="button"
              size="lg"
              aria-expanded={showCreate}
              onClick={() => setShowCreate((v) => !v)}
            >
              <Icon className="h-4 w-4">{PAGE_ICONS.plus}</Icon>
              New pipeline
            </Button>
          ) : undefined
        }
      />

      {showCreate && canConfigure ? (
        <Card className="mb-4" aria-labelledby="new-pipeline-title">
          <CardHeader
            id="new-pipeline-title"
            title="New pipeline"
            subtitle="Name it now — you add and order its stages on the next page."
          />
          <form onSubmit={createPipeline} className="flex flex-wrap items-end gap-3">
            <div className="min-w-[240px] flex-1 md:max-w-md">
              <Field label="Pipeline name" htmlFor="new-pipeline-name" error={createError}>
                <TextField
                  id="new-pipeline-name"
                  value={createName}
                  onChange={(e) => setCreateName(e.currentTarget.value)}
                  placeholder="Sales Pipeline"
                />
              </Field>
            </div>
            <Button type="button" variant="ghost" onClick={() => setShowCreate(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={creating}>
              {creating ? "Creating…" : "Create pipeline"}
            </Button>
          </form>
        </Card>
      ) : null}

      <ListToolbar
        search={
          <SearchInput
            value={search}
            onChange={(value) => {
              setSearch(value)
              setCursor(null)
            }}
            placeholder="Search pipelines…"
            label="Search pipelines"
          />
        }
        extra={
          <>
            <Select
              value={status}
              onChange={(e) => {
                setStatus(e.currentTarget.value)
                setCursor(null)
              }}
              options={STATUS_OPTIONS}
              aria-label="Filter by status"
              className="h-11 w-auto min-w-[150px] rounded-pill"
            />
            <Select
              value={order}
              onChange={(e) => {
                setOrder(e.currentTarget.value)
                setCursor(null)
              }}
              options={SORT_OPTIONS}
              aria-label="Sort pipelines"
              className="h-11 w-auto min-w-[150px] rounded-pill"
            />
          </>
        }
      />

      {error !== null ? (
        <Card>
          <ErrorState message={error} onRetry={() => void load()} />
        </Card>
      ) : (
        <DataTable
          rows={rows}
          columns={columns}
          getRowId={(row) => row.id}
          selectable={canConfigure}
          selectedIds={selectedIds}
          onSelectionChange={setSelectedIds}
          loading={loading}
          onRowCommit={(rowId, patch) => void inlineCommit(rowId, patch)}
          pagination={{ cursor, ...pagination }}
          onPageChange={(next) => setCursor(next)}
          empty={
            <EmptyState
              title="No pipelines yet"
              description={
                canConfigure
                  ? "Create your first pipeline to model a sales or delivery process."
                  : "No pipelines yet. A workspace admin or owner sets them up."
              }
              action={
                canConfigure ? (
                  <Button type="button" size="lg" onClick={() => setShowCreate(true)}>
                    <Icon className="h-4 w-4">{PAGE_ICONS.plus}</Icon>
                    New pipeline
                  </Button>
                ) : undefined
              }
            />
          }
        />
      )}
      {loading && rows.length === 0 && !error ? (
        <div className="flex flex-col gap-2" aria-hidden="true">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-full" />
        </div>
      ) : null}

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
        title={`Delete ${selectedIds.length} pipelines?`}
        description="They move to trash and can be restored from the record page."
        confirmLabel="Delete"
        danger
        loading={bulkWorking}
        onConfirm={() => void bulkDelete()}
      />
    </div>
  )
}
