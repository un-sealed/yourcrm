"use client"

import { useState } from "react"
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query"
import {
  BulkBar,
  Button,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  type DataTableColumn,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch, apiFetchRaw } from "@/lib/api-client"
import { RequireWorkspaceAccess } from "@/components/access-gate"
import { Card, PageHeader } from "@/components/page"
import { FileTypeTile } from "@/components/files/file-tile"
import { refreshFiles } from "@/components/files/record-files"
import { formatBytes, type StoredFile, type StoredFilesPage } from "@/components/files/types"
import { AttachedTo } from "../_components/attached-to"
import { forEachFile } from "../_components/for-each-file"
import { SpaceUsed } from "../_components/space-used"

/** Deleted files. They take up space until somebody deletes them for good. */
export default function FilesTrashPage() {
  return (
    <RequireWorkspaceAccess action="delete" title="Trash" eyebrow="Files">
      <Trash />
    </RequireWorkspaceAccess>
  )
}

function columns(
  restore: (ids: string[]) => void,
  removeForGood: (ids: string[]) => void,
  working: boolean,
): DataTableColumn<StoredFile>[] {
  return [
    {
      id: "fileName",
      header: "Name",
      accessor: (row) => (
        <span className="inline-flex items-center gap-3 font-semibold text-ink-primary">
          <FileTypeTile mimeType={row.mimeType} fileName={row.fileName} size="sm" />
          {row.fileName}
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
      id: "deletedAt",
      header: "Deleted",
      accessor: (row) => (
        <span className="tabular-nums text-ink-secondary">
          {row.deletedAt ? new Date(row.deletedAt).toLocaleDateString() : ""}
        </span>
      ),
    },
    {
      id: "actions",
      header: <span className="sr-only">Actions</span>,
      align: "right",
      accessor: (row) => (
        <span className="inline-flex gap-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={working}
            aria-label={`Restore ${row.fileName}`}
            onClick={() => restore([row.id])}
          >
            Restore
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-bad hover:text-bad"
            disabled={working}
            aria-label={`Delete ${row.fileName} for good`}
            onClick={() => removeForGood([row.id])}
          >
            Delete for good
          </Button>
        </span>
      ),
    },
  ]
}

function Trash() {
  const client = useQueryClient()
  const [cursor, setCursor] = useState<string | null>(null)
  const [selected, setSelected] = useState<string[]>([])
  const [removing, setRemoving] = useState<string[]>([])
  const [working, setWorking] = useState(false)

  const list = useQuery({
    queryKey: ["files", "trash", cursor],
    queryFn: ({ signal }) => {
      const query = new URLSearchParams({ deleted: "true", limit: "25" })
      if (cursor !== null) query.set("cursor", cursor)
      return apiFetchRaw<StoredFilesPage>(`/api/v1/files?${query.toString()}`, { signal })
    },
    placeholderData: keepPreviousData,
  })

  const finish = () => {
    setSelected([])
    setRemoving([])
    setWorking(false)
    // The page may be empty now.
    setCursor(null)
    refreshFiles(client)
  }
  const restore = async (ids: string[]) => {
    setWorking(true)
    await forEachFile(
      ids,
      (id) => apiFetch(`/api/v1/files/${id}/restore`, { method: "POST" }),
      "restored",
    )
    finish()
  }
  const removeForGood = async () => {
    setWorking(true)
    await forEachFile(
      removing,
      (id) => apiFetch(`/api/v1/files/${id}/permanent`, { method: "DELETE" }),
      "deleted for good",
    )
    finish()
  }

  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader
        back={{ href: "/app/files", label: "Files" }}
        eyebrow="Files"
        title="Trash"
        description="Deleted files still take up space. Delete them for good to make room."
        actions={<SpaceUsed />}
      />
      {list.isError && !list.data ? (
        <Card>
          <ErrorState
            message={
              list.error instanceof ApiError ? list.error.message : "Could not load the trash."
            }
            onRetry={() => void list.refetch()}
          />
        </Card>
      ) : (
        <DataTable
          ariaLabel="Deleted files"
          rows={list.data?.data ?? []}
          columns={columns((ids) => void restore(ids), setRemoving, working)}
          getRowId={(row) => row.id}
          selectable
          selectedIds={selected}
          onSelectionChange={setSelected}
          loading={list.isFetching && !list.isRefetching}
          pagination={{
            cursor,
            nextCursor: list.data?.pagination.nextCursor ?? null,
            limit: list.data?.pagination.limit ?? 25,
          }}
          onPageChange={(next) => {
            setSelected([])
            setCursor(next)
          }}
          empty={
            <EmptyState title="The trash is empty" description="Files you delete end up here." />
          }
        />
      )}
      <BulkBar selectedCount={selected.length} onClear={() => setSelected([])}>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={working}
          onClick={() => void restore(selected)}
        >
          Restore
        </Button>
        <Button
          type="button"
          variant="destructive"
          size="sm"
          disabled={working}
          onClick={() => setRemoving(selected)}
        >
          Delete for good
        </Button>
      </BulkBar>
      <ConfirmDialog
        open={removing.length > 0}
        onOpenChange={(open) => {
          if (!open) setRemoving([])
        }}
        title={
          removing.length === 1
            ? "Delete 1 file for good?"
            : `Delete ${removing.length} files for good?`
        }
        description="Nobody can bring them back after this."
        confirmLabel="Delete for good"
        danger
        loading={working}
        onConfirm={() => void removeForGood()}
      />
    </div>
  )
}
