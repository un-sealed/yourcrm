"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  Badge,
  BulkBar,
  Button,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  FilterBuilder,
  SavedViews,
  decodeFilterTree,
  emptyFilterTree,
  encodeFilterTree,
  type DataTableColumn,
  type FilterTree,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch, apiFetchRaw } from "@/lib/api-client"
import { countConditions } from "@/lib/filter-count"
import { useWorkspaceAccess } from "@/lib/use-me"
import { ActionLink, ListToolbar, PAGE_ICONS, PageHeader, SearchInput } from "@/components/page"
import { ActivityGlyph } from "./_components/activity-glyph"
import { treeToActivitiesParams } from "./_components/filters"
import {
  ACTIVITY_FILTER_FIELDS,
  type ActivitiesListResponse,
  type Activity,
} from "./_components/types"

type SavedViewState = { id: string; name: string; tree: FilterTree; search: string }

const VIEWS_KEY = "unsealed-crm.activities.views"

function readViews(): SavedViewState[] {
  try {
    const raw = window.localStorage.getItem(VIEWS_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (v): v is SavedViewState =>
        typeof v === "object" && v !== null && typeof (v as { id: string }).id === "string",
    )
  } catch {
    return []
  }
}

function statusTone(status: string): "success" | "secondary" | "warning" {
  if (status === "completed") return "success"
  if (status === "cancelled") return "secondary"
  return "warning"
}

function activityColumns(): DataTableColumn<Activity>[] {
  return [
    {
      id: "title",
      header: "Title",
      sortable: true,
      accessor: (row) => (
        <Link
          href={`/app/activities/${row.id}`}
          className="group inline-flex items-center gap-3 font-semibold text-ink-primary"
        >
          <ActivityGlyph type={row.type} />
          <span className="group-hover:underline">{row.title}</span>
        </Link>
      ),
    },
    {
      id: "type",
      header: "Type",
      accessor: (row) => <Badge tone="secondary">{row.type}</Badge>,
    },
    {
      id: "status",
      header: "Status",
      accessor: (row) => <Badge tone={statusTone(row.status)}>{row.status}</Badge>,
    },
    {
      id: "subject",
      header: "Subject",
      accessor: (row) =>
        row.subjectType ? (
          <span className="text-sm">
            <span className="capitalize text-ink-secondary">{row.subjectType}</span>
            <span className="text-ink-muted"> · {row.subjectId}</span>
          </span>
        ) : (
          <span className="text-ink-muted">—</span>
        ),
    },
  ]
}

export default function ActivitiesListPage() {
  const access = useWorkspaceAccess()
  const canCreate = access.can("create")
  const canUpdate = access.can("update")
  const canDelete = access.can("delete")
  const [rows, setRows] = useState<Activity[]>([])
  const [pagination, setPagination] = useState<{ nextCursor: string | null; limit: number }>({
    nextCursor: null,
    limit: 25,
  })
  const [cursor, setCursor] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const [tree, setTree] = useState<FilterTree>(() => emptyFilterTree())
  const [views, setViews] = useState<SavedViewState[]>([])
  const [activeViewId, setActiveViewId] = useState<string | null>(null)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false)
  const [bulkWorking, setBulkWorking] = useState(false)

  const params = useMemo(() => {
    const fromTree = treeToActivitiesParams(tree)
    const query = search.trim() !== "" ? search.trim() : fromTree.query
    return { query, type: fromTree.type, status: fromTree.status }
  }, [search, tree])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({ limit: "25" })
      if (cursor) qs.set("cursor", cursor)
      if (params.query) qs.set("query", params.query)
      if (params.type) qs.set("type", params.type)
      if (params.status) qs.set("status", params.status)
      const res = await apiFetchRaw<ActivitiesListResponse>(`/api/v1/activities?${qs.toString()}`)
      setRows(res.data)
      setPagination(res.pagination)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load activities.")
    } finally {
      setLoading(false)
    }
  }, [cursor, params.query, params.type, params.status])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    setViews(readViews())
    try {
      const url = new URL(window.location.href)
      const encoded = url.searchParams.get("filter")
      if (encoded) setTree(decodeFilterTree(encoded))
      const q = url.searchParams.get("q")
      if (q) setSearch(q)
    } catch {
      // Shareable URLs are best-effort; the list works without them.
    }
  }, [])

  useEffect(() => {
    try {
      const url = new URL(window.location.href)
      url.searchParams.set("filter", encodeFilterTree(tree))
      if (search.trim() !== "") url.searchParams.set("q", search.trim())
      else url.searchParams.delete("q")
      window.history.replaceState(null, "", url.toString())
    } catch {
      // Non-browser render: skip URL persistence.
    }
  }, [tree, search])

  const persistViews = (next: SavedViewState[]) => {
    setViews(next)
    try {
      window.localStorage.setItem(VIEWS_KEY, JSON.stringify(next))
    } catch {
      // Private mode etc: views stay in memory for the session.
    }
  }

  const inlineCommit = useCallback(
    async (rowId: string, patch: Partial<Activity>) => {
      try {
        const updated = await apiFetch<Activity>(`/api/v1/activities/${rowId}`, {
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

  // Inline edits are PATCHes (update); without it the cells stay read-only.
  const columns = useMemo(
    () => activityColumns().map((c) => (canUpdate ? c : { ...c, renderEdit: undefined })),
    [canUpdate],
  )

  const bulkDelete = async () => {
    setBulkWorking(true)
    try {
      for (const id of selectedIds) {
        await apiFetchRaw(`/api/v1/activities/${id}`, { method: "DELETE" })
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

  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader
        eyebrow="Workspace"
        title="Activities"
        description="Notes, calls, meetings and emails logged against your records."
        actions={
          canCreate ? (
            <ActionLink href="/app/activities/new" icon={PAGE_ICONS.plus}>
              New activity
            </ActionLink>
          ) : undefined
        }
      />

      <ListToolbar
        activeFilters={countConditions(tree)}
        search={
          <SearchInput
            value={search}
            onChange={(value) => {
              setSearch(value)
              setCursor(null)
            }}
            placeholder="Search activities…"
            label="Search activities"
          />
        }
        views={
          <SavedViews
            views={views}
            activeId={activeViewId}
            onSelect={(id) => {
              const view = views.find((v) => v.id === id)
              if (view) {
                setActiveViewId(id)
                setTree(view.tree)
                setSearch(view.search)
                setCursor(null)
              }
            }}
            onCreate={(name) => {
              const view: SavedViewState = {
                id: crypto.randomUUID(),
                name,
                tree,
                search,
              }
              persistViews([...views, view])
              setActiveViewId(view.id)
            }}
            onRename={(id, name) =>
              persistViews(views.map((v) => (v.id === id ? { ...v, name } : v)))
            }
            onDelete={(id) => {
              persistViews(views.filter((v) => v.id !== id))
              if (activeViewId === id) setActiveViewId(null)
            }}
          />
        }
        filters={
          <FilterBuilder
            value={tree}
            onChange={(next) => {
              setTree(next)
              setCursor(null)
            }}
            fields={ACTIVITY_FILTER_FIELDS}
          />
        }
      />

      {error !== null ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : (
        <DataTable
          rows={rows}
          columns={columns}
          getRowId={(row) => row.id}
          selectable={canDelete}
          selectedIds={selectedIds}
          onSelectionChange={setSelectedIds}
          loading={loading}
          onRowCommit={(rowId, patch) => void inlineCommit(rowId, patch)}
          pagination={{ cursor, ...pagination }}
          onPageChange={(next) => setCursor(next)}
          empty={
            <EmptyState
              title="No activities yet"
              description="Log your first note, call, meeting or email to start the timeline."
              action={
                canCreate ? (
                  <ActionLink href="/app/activities/new" icon={PAGE_ICONS.plus}>
                    New activity
                  </ActionLink>
                ) : undefined
              }
            />
          }
        />
      )}
      <BulkBar
        selectedCount={canDelete ? selectedIds.length : 0}
        onClear={() => setSelectedIds([])}
      >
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
        title={`Delete ${selectedIds.length} activities?`}
        description="They move to trash and can be restored from the record page."
        confirmLabel="Delete"
        danger
        loading={bulkWorking}
        onConfirm={() => void bulkDelete()}
      />
    </div>
  )
}
