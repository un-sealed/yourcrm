"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import {
  BulkBar,
  Button,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  Field,
  FilterBuilder,
  SavedViews,
  Skeleton,
  TextField,
  cn,
  decodeFilterTree,
  emptyFilterTree,
  encodeFilterTree,
  toast,
  type DataTableColumn,
  type FilterTree,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch, apiFetchRaw } from "@/lib/api-client"
import { countConditions } from "@/lib/filter-count"
import { useWorkspaceAccess } from "@/lib/use-me"
import { Card, CardHeader, Icon, ListToolbar, PageHeader, SearchInput } from "@/components/page"
import { treeToFilesParams } from "./_components/filters"
import { FileGrid } from "./_components/file-grid"
import { FileTypeTile } from "./_components/file-tile"
import {
  FILE_FILTER_FIELDS,
  formatBytes,
  subjectHref,
  subjectLabel,
  type FileItem,
  type FilesListResponse,
  type UploadUrlResponse,
} from "./_components/types"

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

const UPLOAD_ICON = <path d="M12 16V4M7 9l5-5 5 5M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />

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

function fileColumns(): DataTableColumn<FileItem>[] {
  return [
    {
      id: "fileName",
      header: "Name",
      sortable: true,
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
      sortable: true,
      accessor: (row) =>
        row.mimeType ? (
          <span className="text-[13px] text-ink-secondary">{row.mimeType}</span>
        ) : (
          <span className="text-ink-muted">—</span>
        ),
    },
    {
      id: "sizeBytes",
      header: "Size",
      sortable: true,
      accessor: (row) => (
        <span className="tabular-nums text-ink-secondary">{formatBytes(row.sizeBytes)}</span>
      ),
    },
    {
      id: "subject",
      header: "Attached to",
      accessor: (row) => {
        const label = subjectLabel(row)
        if (!label) return <span className="text-ink-muted">—</span>
        const href = subjectHref(row)
        return href ? (
          <Link href={href} className="capitalize text-ink-primary hover:underline">
            {label}
          </Link>
        ) : (
          <span className="capitalize text-ink-secondary">{label}</span>
        )
      },
    },
  ]
}

export default function FilesListPage() {
  const access = useWorkspaceAccess()
  const canCreate = access.can("create")
  const canDelete = access.can("delete")
  const [rows, setRows] = useState<FileItem[]>([])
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
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [description, setDescription] = useState("")
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [pickedName, setPickedName] = useState<string | null>(null)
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

  const params = useMemo(() => {
    const fromTree = treeToFilesParams(tree)
    const query = search.trim() !== "" ? search.trim() : fromTree.query
    return { query, mimeType: fromTree.mimeType, subjectType: fromTree.subjectType }
  }, [search, tree])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({ limit: "25" })
      if (cursor) qs.set("cursor", cursor)
      if (params.query) qs.set("query", params.query)
      if (params.mimeType) qs.set("mimeType", params.mimeType)
      if (params.subjectType) qs.set("subjectType", params.subjectType)
      const res = await apiFetchRaw<FilesListResponse>(`/api/v1/files?${qs.toString()}`)
      setRows(res.data)
      setPagination(res.pagination)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load files.")
    } finally {
      setLoading(false)
    }
  }, [cursor, params.mimeType, params.query, params.subjectType])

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

  const upload = async (e: React.FormEvent) => {
    e.preventDefault()
    const picked = fileInputRef.current?.files?.[0]
    if (!picked) {
      setUploadError("Choose a file to upload.")
      return
    }
    setUploadError(null)
    setUploading(true)
    try {
      // 1. Mint a presigned PUT URL (validated + permission-checked server-side).
      const { uploadUrl, storageKey } = await apiFetch<UploadUrlResponse>(
        "/api/v1/files/upload-url",
        {
          method: "POST",
          body: {
            fileName: picked.name,
            mimeType: picked.type === "" ? null : picked.type,
            sizeBytes: picked.size,
          },
        },
      )
      // 2. PUT bytes straight to S3/MinIO — never through the API.
      const put = await fetch(uploadUrl, {
        method: "PUT",
        headers: picked.type === "" ? {} : { "content-type": picked.type },
        body: picked,
      })
      if (!put.ok) throw new Error(`Upload failed with status ${put.status}.`)
      // 3. Store metadata only after the bytes land.
      await apiFetch<FileItem>("/api/v1/files", {
        method: "POST",
        body: {
          fileName: picked.name,
          mimeType: picked.type === "" ? null : picked.type,
          sizeBytes: picked.size,
          storageKey,
          ...(description.trim() === "" ? {} : { description: description.trim() }),
        },
      })
      if (fileInputRef.current) fileInputRef.current.value = ""
      setPickedName(null)
      setDescription("")
      toast({ title: "File uploaded", description: picked.name })
      await load()
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Upload failed. Try again."
      setUploadError(message)
    } finally {
      setUploading(false)
    }
  }

  const columns = useMemo(() => fileColumns(), [])

  const bulkDelete = async () => {
    setBulkWorking(true)
    try {
      for (const id of selectedIds) {
        await apiFetchRaw(`/api/v1/files/${id}`, { method: "DELETE" })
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

  const empty = (
    <EmptyState
      title="No files yet"
      description="Upload your first file to attach documents to records."
    />
  )

  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader
        eyebrow="Insights"
        title="Files"
        description="Documents and attachments shared across your records."
      />

      {canCreate ? (
        <Card className="mb-4">
          <form onSubmit={upload} aria-label="Upload a file">
            <CardHeader
              title="Upload a file"
              subtitle="Files go straight to storage; attach them to people, companies or deals."
            />
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] lg:items-end">
              <Field label="File" htmlFor="file-upload" error={uploadError}>
                <label
                  htmlFor="file-upload"
                  className="flex h-11 cursor-pointer items-center gap-3 rounded-pill bg-surface-2 pl-1.5 pr-4 text-sm transition-colors focus-within:ring-2 focus-within:ring-border-strong hover:bg-border"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-volt text-volt-ink">
                    <Icon className="h-4 w-4">{UPLOAD_ICON}</Icon>
                  </span>
                  <span
                    className={cn(
                      "min-w-0 truncate",
                      pickedName === null ? "text-ink-muted" : "font-semibold text-ink-primary",
                    )}
                  >
                    {pickedName ?? "Choose a file…"}
                  </span>
                  <input
                    id="file-upload"
                    ref={fileInputRef}
                    type="file"
                    className="sr-only"
                    aria-label="Choose a file to upload"
                    onChange={(e) => setPickedName(e.currentTarget.files?.[0]?.name ?? null)}
                  />
                </label>
              </Field>
              <Field label="Description" htmlFor="file-description">
                <TextField
                  id="file-description"
                  value={description}
                  onChange={(e) => setDescription(e.currentTarget.value)}
                  placeholder="What is this file?"
                />
              </Field>
              <Button type="submit" disabled={uploading}>
                {uploading ? "Uploading…" : "Upload"}
              </Button>
            </div>
            {uploadError !== null ? (
              <ErrorState
                className="mt-4 rounded-[16px] bg-surface-2"
                message={uploadError}
                onRetry={() => setUploadError(null)}
              />
            ) : null}
          </form>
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

      {error !== null ? (
        <Card>
          <ErrorState message={error} onRetry={() => void load()} />
        </Card>
      ) : layout === "grid" ? (
        <FileGrid
          rows={rows}
          loading={loading}
          selectedIds={selectedIds}
          onSelectionChange={setSelectedIds}
          pagination={{ cursor, ...pagination }}
          onPageChange={(next) => setCursor(next)}
          empty={empty}
        />
      ) : (
        <>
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
            empty={empty}
          />
          {loading && rows.length === 0 ? (
            <div className="mt-4 flex flex-col gap-2" aria-hidden="true">
              <Skeleton className="h-14 w-full rounded-card" />
              <Skeleton className="h-14 w-full rounded-card" />
            </div>
          ) : null}
        </>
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
        title={`Delete ${selectedIds.length} files?`}
        description="They move to trash and can be restored from the record page."
        confirmLabel="Delete"
        danger
        loading={bulkWorking}
        onConfirm={() => void bulkDelete()}
      />
    </div>
  )
}
