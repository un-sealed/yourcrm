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
  Skeleton,
  decodeFilterTree,
  emptyFilterTree,
  encodeFilterTree,
  type DataTableColumn,
  type FilterTree,
} from "@unsealed-crm/ui"
import { ApiError, apiFetchRaw } from "@/lib/api-client"
import { countConditions } from "@/lib/filter-count"
import {
  ActionLink,
  Card,
  ListToolbar,
  Monogram,
  PAGE_ICONS,
  PageHeader,
  SearchInput,
} from "@/components/page"
import { treeToTicketParams } from "./filters"
import {
  priorityTone,
  statusTone,
  TICKET_FILTER_FIELDS,
  type SupportTicket,
  type SupportTicketListResponse,
} from "./types"
import { useWorkspaceAccess } from "@/lib/use-me"

type SavedViewState = { id: string; name: string; tree: FilterTree; search: string }

const VIEWS_KEY = "unsealed-crm.tickets.views"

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

function ticketColumns(): DataTableColumn<SupportTicket>[] {
  return [
    {
      id: "subject",
      header: "Subject",
      sortable: true,
      accessor: (row) => (
        <Link
          href={`/app/tickets/${row.id}`}
          className="group inline-flex items-center gap-3 font-semibold text-ink-primary"
        >
          <Monogram name={row.subject} size="sm" />
          <span className="group-hover:underline">{row.subject}</span>
        </Link>
      ),
    },
    {
      id: "status",
      header: "Status",
      accessor: (row) => <Badge tone={statusTone(row.status)}>{row.status}</Badge>,
    },
    {
      id: "priority",
      header: "Priority",
      accessor: (row) => <Badge tone={priorityTone(row.priority)}>{row.priority}</Badge>,
    },
    {
      id: "channel",
      header: "Channel",
      accessor: (row) => <span className="capitalize text-ink-secondary">{row.channel}</span>,
    },
    {
      id: "firstResponseDueAt",
      header: "First response due",
      accessor: (row) =>
        row.firstResponseAt !== null ? (
          <Badge tone="success">
            <span aria-hidden="true">✓</span>
            Responded
          </Badge>
        ) : row.firstResponseDueAt !== null ? (
          <span className="tabular-nums text-ink-secondary">
            {new Date(row.firstResponseDueAt).toLocaleString()}
          </span>
        ) : (
          <span className="text-ink-muted">—</span>
        ),
    },
  ]
}

export default function TicketsListPage() {
  const access = useWorkspaceAccess()
  const canCreate = access.can("create")
  const canDelete = access.can("delete")
  const [rows, setRows] = useState<SupportTicket[]>([])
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
    const fromTree = treeToTicketParams(tree)
    const query = search.trim() !== "" ? search.trim() : fromTree.query
    return { query, status: fromTree.status, priority: fromTree.priority }
  }, [search, tree])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({ limit: "25" })
      if (cursor) qs.set("cursor", cursor)
      if (params.query) qs.set("query", params.query)
      if (params.status) qs.set("status", params.status)
      if (params.priority) qs.set("priority", params.priority)
      const res = await apiFetchRaw<SupportTicketListResponse>(`/api/v1/tickets?${qs.toString()}`)
      setRows(res.data)
      setPagination(res.pagination)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load tickets.")
    } finally {
      setLoading(false)
    }
  }, [cursor, params.query, params.status, params.priority])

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

  const columns = useMemo(() => ticketColumns(), [])

  const bulkDelete = async () => {
    setBulkWorking(true)
    try {
      for (const id of selectedIds) {
        await apiFetchRaw(`/api/v1/tickets/${id}`, { method: "DELETE" })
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
        eyebrow="Service"
        title="Tickets"
        description="Customer requests, their priority and how fast you respond."
        actions={
          canCreate ? (
            <ActionLink href="/app/tickets/new" icon={PAGE_ICONS.plus}>
              New ticket
            </ActionLink>
          ) : null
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
            placeholder="Search tickets…"
            label="Search tickets"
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
            fields={TICKET_FILTER_FIELDS}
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
          pagination={{ cursor, ...pagination }}
          onPageChange={(next) => setCursor(next)}
          empty={
            <EmptyState
              title="No tickets yet"
              description="Create a ticket when a customer needs help."
              action={
                canCreate ? (
                  <ActionLink href="/app/tickets/new" icon={PAGE_ICONS.plus}>
                    New ticket
                  </ActionLink>
                ) : null
              }
            />
          }
        />
      )}
      {loading && rows.length === 0 && !error ? (
        <div className="mt-4 flex flex-col gap-2" aria-hidden="true">
          <Skeleton className="h-[60px] w-full rounded-[16px]" />
          <Skeleton className="h-[60px] w-full rounded-[16px]" />
        </div>
      ) : null}

      {canDelete ? (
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
      ) : null}

      <ConfirmDialog
        open={confirmBulkDelete}
        onOpenChange={setConfirmBulkDelete}
        title={`Delete ${selectedIds.length} tickets?`}
        description="They move to trash and can be restored from the record page."
        confirmLabel="Delete"
        danger
        loading={bulkWorking}
        onConfirm={() => void bulkDelete()}
      />
    </div>
  )
}
