"use client"

import { useCallback, useId, useMemo, useState } from "react"
import Link from "next/link"
import {
  useInfiniteQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from "@tanstack/react-query"
import { Button, ConfirmDialog, Dialog, ErrorState, Skeleton, toast } from "@unsealed-crm/ui"
import { ApiError, apiFetch, apiFetchRaw } from "@/lib/api-client"
import { useWorkspaceAccess } from "@/lib/use-me"
import { Card, CardHeader, Icon, PAGE_ICONS } from "@/components/page"
import { downloadFile } from "./file-links"
import { FilePreview } from "./file-preview"
import { FileTypeTile } from "./file-tile"
import { formatBytes, type FileSubjectType, type StoredFile, type StoredFilesPage } from "./types"
import { FileUploads } from "./upload-area"

const DOWNLOAD_ICON = <path d="M12 4v12M7 11l5 5 5-5M4 20h16" />
const PREVIEW_ICON = (
  <>
    <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
    <circle cx="12" cy="12" r="3" />
  </>
)

/** Everything that shows files: lists, record pages and the space that is used. */
export function refreshFiles(client: QueryClient): void {
  void client.invalidateQueries({ queryKey: ["files"] })
}

type Pages = InfiniteData<StoredFilesPage, string | null>

/** The new file on top, at once: waiting for the list would make it vanish for a moment. */
function withFile(list: Pages | undefined, file: StoredFile): Pages | undefined {
  const [first, ...rest] = list?.pages ?? []
  if (!list || !first) return list
  return { ...list, pages: [{ ...first, data: [file, ...first.data] }, ...rest] }
}

/**
 * The files of one record: add, look at, save and delete. One card for people,
 * companies, deals and tickets; who may do what follows the record.
 */
export function RecordFiles({
  subjectType,
  subjectId,
}: {
  subjectType: FileSubjectType
  subjectId: string
}) {
  const titleId = useId()
  const access = useWorkspaceAccess()
  const client = useQueryClient()
  const canAdd = access.can("create")
  const canDelete = access.can("delete")
  const [shown, setShown] = useState<StoredFile | null>(null)
  const [deleting, setDeleting] = useState<StoredFile | null>(null)
  const [working, setWorking] = useState(false)
  const [announcement, setAnnouncement] = useState("")

  const listKey = useMemo(
    () => ["files", "record", subjectType, subjectId],
    [subjectType, subjectId],
  )
  const list = useInfiniteQuery({
    queryKey: listKey,
    queryFn: ({ pageParam, signal }) => {
      const query = new URLSearchParams({ subjectType, subjectId, limit: "10" })
      if (pageParam !== null) query.set("cursor", pageParam)
      return apiFetchRaw<StoredFilesPage>(`/api/v1/files?${query.toString()}`, { signal })
    },
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.pagination.nextCursor,
  })

  const onUploaded = useCallback(
    (file: StoredFile) => {
      client.setQueryData<Pages>(listKey, (old) => withFile(old, file))
      setAnnouncement(`${file.fileName} was added.`)
      refreshFiles(client)
    },
    [client, listKey],
  )
  const closePreview = useCallback(() => setShown(null), [])

  const remove = async () => {
    if (!deleting) return
    setWorking(true)
    try {
      await apiFetch(`/api/v1/files/${deleting.id}`, { method: "DELETE" })
      toast({ title: "File deleted", description: "You can restore it from the trash." })
      setDeleting(null)
    } catch (error) {
      toast({
        title: "Could not delete the file",
        description: error instanceof ApiError ? error.message : "Please try again.",
        tone: "error",
      })
    } finally {
      setWorking(false)
      refreshFiles(client)
    }
  }

  const files = list.data?.pages.flatMap((page) => page.data) ?? []

  return (
    <Card aria-labelledby={titleId} data-testid="record-files">
      <CardHeader id={titleId} title="Files" />
      {canAdd ? (
        <FileUploads
          scope={`${subjectType}:${subjectId}`}
          subject={{ type: subjectType, id: subjectId }}
          onUploaded={onUploaded}
          className="mb-4"
        />
      ) : null}
      <p role="status" className="sr-only">
        {announcement}
      </p>

      {list.isPending ? (
        <div className="flex flex-col gap-2" aria-busy="true" aria-label="Loading files">
          <Skeleton className="h-12 w-full rounded-[16px]" />
          <Skeleton className="h-12 w-full rounded-[16px]" />
        </div>
      ) : list.isError && files.length === 0 ? (
        <ErrorState
          className="rounded-[16px] bg-surface-2 py-6"
          message={
            list.error instanceof ApiError ? list.error.message : "Could not load the files."
          }
          onRetry={() => void list.refetch()}
        />
      ) : files.length === 0 ? (
        <p className="text-sm text-ink-muted">No files yet.</p>
      ) : (
        <ul className="flex flex-col" aria-label="Files">
          {files.map((file) => (
            <li
              key={file.id}
              className="flex items-center gap-3 border-b border-border py-2.5 first:pt-0 last:border-0 last:pb-0"
            >
              <FileTypeTile mimeType={file.mimeType} fileName={file.fileName} size="sm" />
              <div className="min-w-0 flex-1">
                <Link
                  href={`/app/files/${file.id}`}
                  className="block truncate text-[13px] font-semibold text-ink-primary hover:underline"
                  title={file.fileName}
                >
                  {file.fileName}
                </Link>
                <p className="text-[12px] tabular-nums text-ink-muted">
                  {formatBytes(file.sizeBytes)} · {new Date(file.createdAt).toLocaleDateString()}
                </p>
              </div>
              <div className="flex shrink-0">
                {file.preview ? (
                  <RowButton
                    label={`Preview ${file.fileName}`}
                    icon={PREVIEW_ICON}
                    onClick={() => setShown(file)}
                  />
                ) : null}
                <RowButton
                  label={`Download ${file.fileName}`}
                  icon={DOWNLOAD_ICON}
                  onClick={() => void downloadFile(file.id)}
                />
                {canDelete ? (
                  <RowButton
                    label={`Delete ${file.fileName}`}
                    icon={PAGE_ICONS.trash}
                    onClick={() => setDeleting(file)}
                  />
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {list.hasNextPage ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="mt-3"
          disabled={list.isFetchingNextPage}
          onClick={() => void list.fetchNextPage()}
        >
          {list.isFetchingNextPage ? "Loading…" : "Show more"}
        </Button>
      ) : null}

      <PreviewDialog file={shown} onClose={closePreview} />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null)
        }}
        title={`Delete ${deleting?.fileName ?? "this file"}?`}
        description="It moves to the trash, where you can restore it."
        confirmLabel="Delete"
        danger
        loading={working}
        onConfirm={() => void remove()}
      />
    </Card>
  )
}

function RowButton({
  label,
  icon,
  onClick,
}: {
  label: string
  icon: React.ReactNode
  onClick: () => void
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="h-9 w-9"
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <Icon className="h-4 w-4">{icon}</Icon>
    </Button>
  )
}

function PreviewDialog({ file, onClose }: { file: StoredFile | null; onClose: () => void }) {
  // Kept the same between renders: with every new handler the dialog takes the focus again.
  const onOpenChange = useCallback(
    (open: boolean) => {
      if (!open) onClose()
    },
    [onClose],
  )
  return (
    <Dialog
      open={file !== null}
      onOpenChange={onOpenChange}
      title={<span className="break-words">{file?.fileName}</span>}
      className="max-h-[calc(100dvh-2rem)] max-w-4xl overflow-y-auto"
    >
      {file?.preview ? (
        <FilePreview file={{ id: file.id, fileName: file.fileName, preview: file.preview }} />
      ) : null}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose}>
          Close
        </Button>
        {file ? (
          <Button type="button" onClick={() => void downloadFile(file.id)}>
            Download
          </Button>
        ) : null}
      </div>
    </Dialog>
  )
}
