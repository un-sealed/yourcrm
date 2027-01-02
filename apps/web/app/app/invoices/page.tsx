"use client"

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
  FilterBuilder,
  SavedViews,
  Skeleton,
  TextField,
  decodeFilterTree,
  emptyFilterTree,
  encodeFilterTree,
  type DataTableColumn,
  type FilterTree,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch, apiFetchRaw } from "@/lib/api-client"
import { countConditions } from "@/lib/filter-count"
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
import { treeToInvoiceParams } from "./filters"
import { statusTone, type Invoice, type InvoicesListResponse } from "./types"

type SavedViewState = { id: string; name: string; tree: FilterTree; search: string }

const VIEWS_KEY = "unsealed-crm.invoices.views"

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

function invoiceColumns(): DataTableColumn<Invoice>[] {
  return [
    {
      id: "number",
      header: "Number",
      sortable: true,
      accessor: (row) => (
        <Link
          href={`/app/invoices/${row.id}`}
          className="group inline-flex items-center gap-3 font-semibold text-ink-primary"
        >
          <Monogram name={row.number} size="sm" />
          <span className="tabular-nums group-hover:underline">{row.number}</span>
        </Link>
      ),
    },
    {
      id: "status",
      header: "Status",
      accessor: (row) => <Badge tone={statusTone(row.status, false)}>{row.status}</Badge>,
    },
    {
      id: "currency",
      header: "Currency",
      accessor: (row) => (
        <span className="rounded-pill bg-surface-2 px-2.5 py-1 text-[11px] font-semibold tracking-wide text-ink-secondary">
          {row.currency}
        </span>
      ),
    },
    {
      id: "dueDate",
      header: "Due date",
      sortable: true,
      accessor: (row) =>
        row.dueDate ? (
          <span className="tabular-nums text-ink-secondary">{row.dueDate}</span>
        ) : (
          <span className="text-ink-muted">—</span>
        ),
    },
    {
      id: "notes",
      header: "Notes",
      accessor: (row) => (
        <span className="block max-w-48 truncate text-ink-secondary">
          {row.notes ?? <span className="text-ink-muted">—</span>}
        </span>
      ),
      renderEdit: ({ row, onCommit, onCancel }) => (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const value = new FormData(e.currentTarget).get("notes")
            onCommit({ notes: typeof value === "string" && value !== "" ? value : null })
          }}
          className="flex items-center gap-1"
        >
          <TextField
            name="notes"
            defaultValue={row.notes ?? ""}
            aria-label="Edit notes"
            className="h-8 text-[13px]"
          />
          <Button type="submit" size="sm">
            Save
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            <CloseGlyph />
          </Button>
        </form>
      ),
    },
  ]
}

export default function InvoicesListPage() {
  const access = useWorkspaceAccess()
  const canCreate = access.can("create")
  const canUpdate = access.can("update")
  const canDelete = access.can("delete")
  const [rows, setRows] = useState<Invoice[]>([])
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
    const fromTree = treeToInvoiceParams(tree)
    const query = search.trim() !== "" ? search.trim() : fromTree.query
    return { query, status: fromTree.status }
  }, [search, tree])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({ limit: "25" })
      if (cursor) qs.set("cursor", cursor)
      if (params.query) qs.set("query", params.query)
      if (params.status) qs.set("status", params.status)
      const res = await apiFetchRaw<InvoicesListResponse>(`/api/v1/invoices?${qs.toString()}`)
      setRows(res.data)
      setPagination(res.pagination)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load invoices.")
    } finally {
      setLoading(false)
    }
  }, [cursor, params.query, params.status])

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
    async (rowId: string, patch: Partial<Invoice>) => {
      try {
        const updated = await apiFetch<Invoice>(`/api/v1/invoices/${rowId}`, {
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
    () => invoiceColumns().map((c) => (canUpdate ? c : { ...c, renderEdit: undefined })),
    [canUpdate],
  )

  const bulkDelete = async () => {
    setBulkWorking(true)
    try {
      for (const id of selectedIds) {
        await apiFetchRaw(`/api/v1/invoices/${id}`, { method: "DELETE" })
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
        eyebrow="Sales"
        title="Invoices"
        description="What you have billed, what is due and what has been paid."
        actions={
          canCreate ? (
            <ActionLink href="/app/invoices/new" icon={PAGE_ICONS.plus}>
              New invoice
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
            placeholder="Search invoices…"
            label="Search invoices"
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
            fields={[
              { name: "number", label: "Number", type: "text" },
              { name: "notes", label: "Notes", type: "text" },
              {
                name: "status",
                label: "Status",
                type: "select",
                options: [
                  { value: "draft", label: "Draft" },
                  { value: "sent", label: "Sent" },
                  { value: "paid", label: "Paid" },
                  { value: "void", label: "Void" },
                ],
              },
            ]}
          />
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
          selectable={canDelete}
          selectedIds={selectedIds}
          onSelectionChange={setSelectedIds}
          loading={loading}
          onRowCommit={(rowId, patch) => void inlineCommit(rowId, patch)}
          pagination={{ cursor, ...pagination }}
          onPageChange={(next) => setCursor(next)}
          empty={
            <EmptyState
              title="No invoices yet"
              description="Create your first invoice to start billing a customer."
              action={
                canCreate ? (
                  <ActionLink href="/app/invoices/new" icon={PAGE_ICONS.plus}>
                    New invoice
                  </ActionLink>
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
        title={`Delete ${selectedIds.length} invoices?`}
        description="They move to trash and can be restored from the record page."
        confirmLabel="Delete"
        danger
        loading={bulkWorking}
        onConfirm={() => void bulkDelete()}
      />
    </div>
  )
}
