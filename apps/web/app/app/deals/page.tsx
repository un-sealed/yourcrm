"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  BulkBar,
  Button,
  ConfirmDialog,
  DataTable,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  FilterBuilder,
  SavedViews,
  Select,
  Skeleton,
  TextField,
  cn,
  decodeFilterTree,
  type DataTableColumn,
  emptyFilterTree,
  encodeFilterTree,
  toast,
  type FilterTree,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch, apiFetchRaw } from "@/lib/api-client"
import { useWorkspaceAccess } from "@/lib/use-me"
import { countConditions } from "@/lib/filter-count"
import {
  Card,
  Icon,
  ListToolbar,
  Monogram,
  PAGE_ICONS,
  PageHeader,
  SearchInput,
} from "@/components/page"
import {
  DEAL_FILTER_FIELDS,
  DEAL_STAGES,
  formatMoney,
  stageLabel,
  treeToDealsParams,
  weightedValue,
  type Deal,
  type DealsListResponse,
} from "./_components/deals-lib"
import { StageChip, sumAmounts } from "./_components/stage-chip"

const TABLE_ICON = <path d="M3 5h18M3 12h18M3 19h18" />
const BOARD_ICON = (
  <>
    <rect x="3" y="4" width="5" height="16" rx="1.5" />
    <rect x="10" y="4" width="5" height="11" rx="1.5" />
    <rect x="17" y="4" width="4" height="7" rx="1.5" />
  </>
)

type SavedViewState = { id: string; name: string; tree: FilterTree; search: string }

const VIEWS_KEY = "unsealed-crm.deals.views"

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

function dealColumns(): DataTableColumn<Deal>[] {
  return [
    {
      id: "name",
      header: "Deal",
      sortable: true,
      accessor: (row) => (
        <Link
          href={`/app/deals/${row.id}`}
          className="group inline-flex items-center gap-3 font-semibold text-ink-primary"
        >
          <Monogram name={row.name} size="sm" />
          <span className="group-hover:underline">{row.name}</span>
        </Link>
      ),
    },
    {
      id: "amount",
      header: "Amount",
      sortable: true,
      align: "right",
      accessor: (row) => (
        <span className="font-semibold tabular-nums text-ink-primary">
          {formatMoney(row.amount, row.currency)}
        </span>
      ),
    },
    {
      id: "stage",
      header: "Stage",
      accessor: (row) => <StageChip stage={row.stage} />,
    },
    {
      id: "probability",
      header: "Probability",
      align: "right",
      accessor: (row) =>
        row.probability === null || row.probability === undefined ? (
          <span className="text-ink-muted">—</span>
        ) : (
          <span className="tabular-nums text-ink-secondary">{row.probability}%</span>
        ),
    },
    {
      id: "weighted",
      header: "Weighted",
      align: "right",
      accessor: (row) => {
        const value = weightedValue(row)
        return value === null ? (
          <span className="text-ink-muted">—</span>
        ) : (
          <span className="tabular-nums text-ink-secondary">
            {formatMoney(value, row.currency)}
          </span>
        )
      },
    },
    {
      id: "closeDate",
      header: "Close date",
      accessor: (row) =>
        row.expectedCloseDate ? (
          <span className="tabular-nums text-ink-secondary">{row.expectedCloseDate}</span>
        ) : (
          <span className="text-ink-muted">—</span>
        ),
    },
  ]
}

export default function DealsListPage() {
  const access = useWorkspaceAccess()
  const canCreate = access.can("create")
  const canUpdate = access.can("update")
  const canDelete = access.can("delete")
  const [rows, setRows] = useState<Deal[]>([])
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
  const [view, setView] = useState<"table" | "board">("table")
  const [sort, setSort] = useState<{ columnId: string; direction: "asc" | "desc" } | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false)
  const [bulkWorking, setBulkWorking] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [newName, setNewName] = useState("")
  const [newAmount, setNewAmount] = useState("")
  const [newStage, setNewStage] = useState("qualification")
  const [createError, setCreateError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [dragId, setDragId] = useState<string | null>(null)

  const params = useMemo(() => {
    const fromTree = treeToDealsParams(tree)
    const query = search.trim() !== "" ? search.trim() : fromTree.query
    return { query, stage: fromTree.stage }
  }, [search, tree])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({ limit: "25" })
      if (cursor) qs.set("cursor", cursor)
      if (params.query) qs.set("query", params.query)
      if (params.stage) qs.set("stage", params.stage)
      if (sort && ["name", "amount", "expectedCloseDate", "createdAt"].includes(sort.columnId)) {
        qs.set("sort", sort.columnId)
        qs.set("order", sort.direction)
      }
      const res = await apiFetchRaw<DealsListResponse>(`/api/v1/deals?${qs.toString()}`)
      setRows(res.data)
      setPagination(res.pagination)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load deals.")
    } finally {
      setLoading(false)
    }
  }, [cursor, params.query, params.stage, sort])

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

  const moveStage = useCallback(async (rowId: string, stage: string) => {
    try {
      const updated = await apiFetch<Deal>(`/api/v1/deals/${rowId}/stage`, {
        method: "POST",
        body: { stage },
      })
      setRows((prev) => prev.map((row) => (row.id === rowId ? updated : row)))
      toast({ title: "Deal moved", description: `Now in ${stageLabel(stage)}.` })
    } catch (err) {
      toast({
        title: "Move failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    }
  }, [])

  const columns = useMemo(() => dealColumns(), [])

  const grouped = useMemo(() => {
    const map = new Map<string, Deal[]>()
    for (const stage of DEAL_STAGES) map.set(stage, [])
    for (const row of rows) {
      const bucket = map.get(row.stage) ?? []
      bucket.push(row)
      map.set(row.stage, bucket)
    }
    return map
  }, [rows])

  const bulkDelete = async () => {
    setBulkWorking(true)
    try {
      for (const id of selectedIds) {
        await apiFetchRaw(`/api/v1/deals/${id}`, { method: "DELETE" })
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

  const createDeal = async (e: React.FormEvent) => {
    e.preventDefault()
    if (newName.trim() === "") {
      setCreateError("Deal name is required.")
      return
    }
    const parsedAmount = newAmount.trim() === "" ? null : Number(newAmount)
    if (parsedAmount !== null && (!Number.isFinite(parsedAmount) || parsedAmount < 0)) {
      setCreateError("Amount must be zero or more.")
      return
    }
    setCreateError(null)
    setCreating(true)
    try {
      const created = await apiFetch<Deal>("/api/v1/deals", {
        method: "POST",
        body: {
          name: newName.trim(),
          ...(parsedAmount === null ? {} : { amount: parsedAmount }),
          stage: newStage,
        },
      })
      setRows((prev) => [created, ...prev])
      setNewName("")
      setNewAmount("")
      setNewStage("qualification")
      setCreateOpen(false)
      toast({ title: "Deal created", description: `${created.name} was added.` })
    } catch (err) {
      setCreateError(err instanceof ApiError ? err.message : "Could not create the deal.")
    } finally {
      setCreating(false)
    }
  }

  const newDealButton = canCreate ? (
    <Button type="button" size="lg" onClick={() => setCreateOpen(true)}>
      <Icon className="h-4 w-4">{PAGE_ICONS.plus}</Icon>
      New deal
    </Button>
  ) : undefined

  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader
        eyebrow="Sales"
        title="Deals"
        description="Revenue in flight, from qualification through close."
        actions={newDealButton}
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
            placeholder="Search deals…"
            label="Search deals"
          />
        }
        views={
          <SavedViews
            views={views}
            activeId={activeViewId}
            onSelect={(id) => {
              const found = views.find((v) => v.id === id)
              if (found) {
                setActiveViewId(id)
                setTree(found.tree)
                setSearch(found.search)
                setCursor(null)
              }
            }}
            onCreate={(name) => {
              const saved: SavedViewState = {
                id: crypto.randomUUID(),
                name,
                tree,
                search,
              }
              persistViews([...views, saved])
              setActiveViewId(saved.id)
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
        extra={
          <div
            className="flex h-11 items-center rounded-pill bg-surface-2 p-1"
            role="tablist"
            aria-label="View"
          >
            {(["table", "board"] as const).map((v) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={view === v}
                onClick={() => setView(v)}
                className={cn(
                  "inline-flex h-9 items-center gap-1.5 rounded-pill px-3.5 text-[13px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong",
                  view === v
                    ? "bg-surface-1 text-ink-primary shadow-card"
                    : "text-ink-secondary hover:text-ink-primary",
                )}
              >
                <Icon className="h-4 w-4">{v === "table" ? TABLE_ICON : BOARD_ICON}</Icon>
                {v === "table" ? "Table" : "Board"}
              </button>
            ))}
          </div>
        }
        filters={
          <FilterBuilder
            value={tree}
            onChange={(next) => {
              setTree(next)
              setCursor(null)
            }}
            fields={DEAL_FILTER_FIELDS}
          />
        }
      />

      {error !== null ? (
        <Card>
          <ErrorState message={error} onRetry={() => void load()} />
        </Card>
      ) : view === "table" ? (
        <DataTable
          rows={rows}
          columns={columns}
          getRowId={(row) => row.id}
          selectable={canDelete}
          selectedIds={selectedIds}
          onSelectionChange={setSelectedIds}
          loading={loading}
          sort={sort}
          onSortChange={(next) => {
            setSort(next)
            setCursor(null)
          }}
          pagination={{ cursor, ...pagination }}
          onPageChange={(next) => setCursor(next)}
          empty={
            <EmptyState
              title="No deals yet"
              description="Create your first deal to start tracking revenue."
              action={newDealButton}
            />
          }
        />
      ) : loading && rows.length === 0 ? (
        <div
          className="flex gap-3 overflow-x-auto pb-2"
          aria-busy="true"
          aria-label="Loading deals"
        >
          {DEAL_STAGES.slice(0, 4).map((stage) => (
            <div
              key={stage}
              className="flex w-[272px] shrink-0 flex-col gap-2 rounded-[20px] bg-surface-2 p-2.5"
            >
              <Skeleton className="m-1.5 h-5 w-28" />
              <Skeleton className="h-[112px] w-full rounded-[16px]" />
              <Skeleton className="h-[112px] w-full rounded-[16px]" />
            </div>
          ))}
        </div>
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState
            title="No deals yet"
            description="Create your first deal to start tracking revenue."
            action={newDealButton}
          />
        </Card>
      ) : (
        <div className="-mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-3">
          {DEAL_STAGES.map((stage) => {
            const deals = grouped.get(stage) ?? []
            const total = sumAmounts(deals)
            return (
              <section
                key={stage}
                aria-label={`${stageLabel(stage)} deals`}
                className="flex min-h-40 w-[272px] shrink-0 snap-start flex-col gap-2 rounded-[20px] bg-surface-2 p-2.5"
                onDragOver={(e) => {
                  e.preventDefault()
                }}
                onDrop={(e) => {
                  e.preventDefault()
                  if (dragId && canUpdate) {
                    const current = rows.find((row) => row.id === dragId)
                    if (current && current.stage !== stage) void moveStage(dragId, stage)
                    setDragId(null)
                  }
                }}
              >
                <header className="flex flex-col gap-1 px-1.5 pb-1 pt-1">
                  <h2 className="flex items-center justify-between gap-2 text-sm font-semibold text-ink-primary">
                    <span className="inline-flex items-center gap-2">
                      <span
                        aria-hidden="true"
                        className={cn(
                          "h-2 w-2 rounded-full",
                          stage === "won"
                            ? "bg-good"
                            : stage === "lost"
                              ? "bg-bad"
                              : "bg-ink-muted",
                        )}
                      />
                      {stageLabel(stage)}
                    </span>
                    <span className="flex h-6 min-w-6 items-center justify-center rounded-pill bg-surface-1 px-2 text-[12px] font-semibold tabular-nums text-ink-secondary">
                      {deals.length}
                    </span>
                  </h2>
                  <p className="pl-4 text-[13px] text-ink-muted">{total ?? "No amount"}</p>
                </header>
                {deals.map((deal) => (
                  <article
                    key={deal.id}
                    draggable={canUpdate}
                    onDragStart={() => setDragId(deal.id)}
                    onDragEnd={() => setDragId(null)}
                    className={cn(
                      "flex flex-col gap-3 rounded-[16px] bg-surface-1 p-3.5 shadow-card transition-shadow hover:shadow-pop",
                      canUpdate && "cursor-grab active:cursor-grabbing",
                      dragId === deal.id && "opacity-60",
                    )}
                  >
                    <div className="flex items-start gap-2.5">
                      <Monogram name={deal.name} size="sm" />
                      <div className="min-w-0 flex-1">
                        <Link
                          href={`/app/deals/${deal.id}`}
                          className="block truncate text-sm font-semibold text-ink-primary hover:underline"
                        >
                          {deal.name}
                        </Link>
                        <p className="truncate text-[12px] text-ink-muted">
                          {deal.expectedCloseDate
                            ? `Closes ${deal.expectedCloseDate}`
                            : "No close date"}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-end justify-between gap-2">
                      <p className="text-[19px] font-light leading-none tracking-[-0.02em] text-ink-primary">
                        {formatMoney(deal.amount, deal.currency)}
                      </p>
                      {deal.probability !== null && deal.probability !== undefined ? (
                        <span className="rounded-pill bg-surface-2 px-2 py-0.5 text-[12px] font-semibold tabular-nums text-ink-secondary">
                          {deal.probability}%
                        </span>
                      ) : null}
                    </div>
                    <Select
                      aria-label={`Move ${deal.name} to another stage`}
                      value={deal.stage}
                      disabled={!canUpdate}
                      title={access.reason("update") ?? undefined}
                      onChange={(e) => {
                        if (e.currentTarget.value !== deal.stage) {
                          void moveStage(deal.id, e.currentTarget.value)
                        }
                      }}
                      options={DEAL_STAGES.map((s) => ({ value: s, label: stageLabel(s) }))}
                      className="h-8 text-[13px]"
                    />
                  </article>
                ))}
                {deals.length === 0 ? (
                  <p className="hatch rounded-[16px] px-3 py-6 text-center text-[12px] text-ink-muted">
                    Drop a deal here
                  </p>
                ) : null}
              </section>
            )
          })}
        </div>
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

      <Dialog
        open={createOpen && canCreate}
        onOpenChange={setCreateOpen}
        title="New deal"
        description="Deals track revenue from qualification through close."
      >
        <form onSubmit={createDeal} className="mt-4 flex flex-col gap-4">
          <Field label="Deal name" htmlFor="deal-name" required error={createError}>
            <TextField
              id="deal-name"
              value={newName}
              onChange={(e) => setNewName(e.currentTarget.value)}
              placeholder="Acme renewal"
              required
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Amount" htmlFor="deal-amount">
              <TextField
                id="deal-amount"
                type="number"
                min="0"
                step="0.01"
                value={newAmount}
                onChange={(e) => setNewAmount(e.currentTarget.value)}
                placeholder="50000"
              />
            </Field>
            <Field label="Stage" htmlFor="deal-stage">
              <Select
                id="deal-stage"
                value={newStage}
                onChange={(e) => setNewStage(e.currentTarget.value)}
                options={DEAL_STAGES.filter((s) => s !== "won" && s !== "lost").map((s) => ({
                  value: s,
                  label: stageLabel(s),
                }))}
              />
            </Field>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={creating}>
              {creating ? "Saving…" : "Create deal"}
            </Button>
          </div>
        </form>
      </Dialog>

      <ConfirmDialog
        open={confirmBulkDelete}
        onOpenChange={setConfirmBulkDelete}
        title={`Delete ${selectedIds.length} deals?`}
        description="They move to trash and can be restored from the record page."
        confirmLabel="Delete"
        danger
        loading={bulkWorking}
        onConfirm={() => void bulkDelete()}
      />
    </div>
  )
}
