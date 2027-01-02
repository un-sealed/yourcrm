"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  BulkBar,
  Button,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  FilterBuilder,
  SavedViews,
  cn,
  decodeFilterTree,
  emptyFilterTree,
  toast,
  type DataTableColumn,
  type FilterTree,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch, apiFetchRaw } from "@/lib/api-client"
import { countConditions } from "@/lib/filter-count"
import { listAddress } from "@/lib/list-address"
import { useWorkspaceAccess } from "@/lib/use-me"
import {
  ActionLink,
  Card,
  CardHeader,
  Icon,
  ListToolbar,
  PAGE_ICONS,
  PageHeader,
  SearchInput,
} from "@/components/page"
import { fileTypeName } from "@/components/files/file-kind"
import { FileTypeTile } from "@/components/files/file-tile"
import { refreshFiles } from "@/components/files/record-files"
import { formatBytes, type StoredFile, type StoredFilesPage } from "@/components/files/types"
import { FileUploads } from "@/components/files/upload-area"
import { AttachedTo } from "./_components/attached-to"
import { FILE_FILTER_FIELDS, treeToFilesParams } from "./_components/filters"
import { FileGrid } from "./_components/file-grid"
import { forEachFile } from "./_components/for-each-file"
import { SpaceUsed } from "./_components/space-used"

type SavedViewState = { id: string; name: string; tree: FilterTree; search: string }

const VIEWS_KEY = "unsealed-crm.files.views"
const LAYOUT_KEY = "unsealed-crm.files.layout"

type Layout = "grid" | "list"

const LAYOUT_ICONS: Record<Layout, React.ReactNode> = {
  grid: (
    <>
      <rect x="4" y="4" width="7" height="7" rx="2" />
      <rect x="13" y="4" width="7" height="7" rx="2" />
      <rect x="4" y="13" width="7" height="7" rx="2" />
      <rect x="13" y="13" width="7" height="7" rx="2" />
    </>
  ),
  list: <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />,
}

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

const COLUMNS: DataTableColumn<StoredFile>[] = [
  {
    id: "fileName",
    header: "Name",
    accessor: (row) => (
      <Link
        href={`/app/files/${row.id}`}
        className="group inline-flex items-center gap-3 font-semibold text-ink-primary"
      >
        <FileTypeTile mimeType={row.mimeType} fileName={row.fileName} size="sm" />
        <span className="group-hover:underline">{row.fileName}</span>
      </Link>
    ),
  },
  {
    id: "mimeType",
    header: "Type",
    accessor: (row) => (
      <span className="text-[13px] text-ink-secondary">
        {fileTypeName(row.mimeType, row.fileName)}
      </span>
    ),
  },
  {
    id: "sizeBytes",
    header: "Size",
    accessor: (row) => (
      <span className="tabular-nums text-ink-secondary">{formatBytes(row.sizeBytes)}</span>
    ),
  },
  { id: "attachedTo", header: "Attached to", accessor: (row) => <AttachedTo file={row} /> },
  {
    id: "createdAt",
    header: "Added",
    accessor: (row) => (
      <span className="tabular-nums text-ink-secondary">
        {new Date(row.createdAt).toLocaleDateString()}
      </span>
    ),
  },
]

export default function FilesPage() {
  const access = useWorkspaceAccess()
  const client = useQueryClient()
  const canDelete = access.can("delete")
  const [cursor, setCursor] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const [tree, setTree] = useState<FilterTree>(() => emptyFilterTree())
  const [views, setViews] = useState<SavedViewState[]>([])
  const [activeViewId, setActiveViewId] = useState<string | null>(null)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false)
  const [bulkWorking, setBulkWorking] = useState(false)
  const [layout, setLayout] = useState<Layout>("grid")

  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(LAYOUT_KEY)
      if (stored === "grid" || stored === "list") setLayout(stored)
    } catch {
      // Storage unavailable: default layout.
    }
  }, [])

  const chooseLayout = (next: Layout) => {
    setLayout(next)
    try {
      window.localStorage.setItem(LAYOUT_KEY, next)
    } catch {
      // Storage unavailable: layout stays for this visit only.
    }
  }

  const query = useMemo(() => {
    const fromTree = treeToFilesParams(tree)
    const name = search.trim() !== "" ? search.trim() : fromTree.query
    const params = new URLSearchParams({ limit: "25" })
    if (cursor) params.set("cursor", cursor)
    if (name) params.set("query", name)
    if (fromTree.mimeType) params.set("mimeType", fromTree.mimeType)
    if (fromTree.subjectType) params.set("subjectType", fromTree.subjectType)
    return params.toString()
  }, [cursor, search, tree])

  const list = useQuery({
    queryKey: ["files", "list", query],
    queryFn: ({ signal }) => apiFetchRaw<StoredFilesPage>(`/api/v1/files?${query}`, { signal }),
    placeholderData: keepPreviousData,
  })
  const rows = list.data?.data ?? []
  const pagination = {
    cursor,
    nextCursor: list.data?.pagination.nextCursor ?? null,
    limit: list.data?.pagination.limit ?? 25,
  }
  // Another view is on its way. Reading the same one again, after an upload say, is not worth a sign.
  const loading = list.isPending || list.isPlaceholderData
  const filtered = search.trim() !== "" || tree.children.length > 0

  const onUploaded = useCallback(
    (file: StoredFile) => {
      toast({ title: "File added", description: file.fileName })
      refreshFiles(client)
    },
    [client],
  )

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
      window.history.replaceState(null, "", listAddress(window.location.href, tree, search))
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

  const bulkDelete = async () => {
    setBulkWorking(true)
    await forEachFile(
      selectedIds,
      (id) => apiFetch(`/api/v1/files/${id}`, { method: "DELETE" }),
      "moved to the trash",
    )
    setSelectedIds([])
    setConfirmBulkDelete(false)
    setBulkWorking(false)
    refreshFiles(client)
  }

  const empty = filtered ? (
    <EmptyState title="No files match" description="Try another name, or remove a filter." />
  ) : (
    <EmptyState
      title="No files yet"
      description="Add files here, or on the page of a person, company, deal or ticket."
    />
  )

  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader
        eyebrow="Insights"
        title="Files"
        description="Everything you can open, from all your records."
        actions={
          canDelete ? (
            <ActionLink href="/app/files/trash" variant="outline" icon={PAGE_ICONS.trash}>
              Trash
            </ActionLink>
          ) : null
        }
      />

      {access.can("create") ? (
        <Card className="mb-4" aria-labelledby="add-files-title">
          <CardHeader
            id="add-files-title"
            title="Add files"
            subtitle="To attach files to a person, company, deal or ticket, add them on its page."
            action={<SpaceUsed />}
          />
          <FileUploads scope="files" onUploaded={onUploaded} />
        </Card>
      ) : null}

      <ListToolbar
        activeFilters={countConditions(tree)}
        search={
          <SearchInput
            value={search}
            onChange={(value) => {
              setSearch(value)
              setCursor(null)
            }}
            placeholder="Search files…"
            label="Search files"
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
        extra={
          <div
            role="group"
            aria-label="Layout"
            className="inline-flex h-11 items-center gap-1 rounded-pill bg-surface-2 p-1"
          >
            {(["grid", "list"] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={layout === option}
                aria-label={option === "grid" ? "Grid view" : "List view"}
                onClick={() => chooseLayout(option)}
                className={cn(
                  "flex h-9 w-9 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong",
                  layout === option
                    ? "bg-brand text-surface-1"
                    : "text-ink-secondary hover:text-ink-primary",
                )}
              >
                <Icon className="h-4 w-4">{LAYOUT_ICONS[option]}</Icon>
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
            fields={FILE_FILTER_FIELDS}
          />
        }
      />

      {list.isError && !list.data ? (
        <Card>
          <ErrorState
            message={
              list.error instanceof ApiError ? list.error.message : "Could not load the files."
            }
            onRetry={() => void list.refetch()}
          />
        </Card>
      ) : layout === "grid" ? (
        <FileGrid
          rows={rows}
          loading={loading}
          selectable={canDelete}
          selectedIds={selectedIds}
          onSelectionChange={setSelectedIds}
          pagination={pagination}
          onPageChange={setCursor}
          empty={empty}
        />
      ) : (
        <DataTable
          ariaLabel="Files"
          rows={rows}
          columns={COLUMNS}
          getRowId={(row) => row.id}
          selectable={canDelete}
          selectedIds={selectedIds}
          onSelectionChange={setSelectedIds}
          loading={loading}
          pagination={pagination}
          onPageChange={setCursor}
          empty={empty}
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
        title={selectedIds.length === 1 ? "Delete 1 file?" : `Delete ${selectedIds.length} files?`}
        description="They move to the trash, where you can restore them."
        confirmLabel="Delete"
        danger
        loading={bulkWorking}
        onConfirm={() => void bulkDelete()}
      />
    </div>
  )
}
