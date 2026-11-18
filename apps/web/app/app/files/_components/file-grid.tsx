"use client"

import Link from "next/link"
import { Button, Checkbox, Skeleton, cn } from "@unsealed-crm/ui"
import { FileTypeTile } from "./file-tile"
import { formatBytes, subjectHref, subjectLabel, type FileItem } from "./types"

/**
 * Gallery view of the files list: one card per file with its type tile,
 * name, size/date and attachment. Shares selection and cursor pagination
 * with the table view so bulk actions work in either layout.
 */
export function FileGrid({
  rows,
  loading,
  selectedIds,
  onSelectionChange,
  pagination,
  onPageChange,
  empty,
}: {
  rows: FileItem[]
  loading: boolean
  selectedIds: string[]
  onSelectionChange: (ids: string[]) => void
  pagination: { cursor: string | null; nextCursor: string | null; limit: number }
  onPageChange: (cursor: string | null) => void
  empty: React.ReactNode
}) {
  if (loading && rows.length === 0) {
    return (
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" aria-hidden="true">
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className="h-[148px] rounded-card" />
        ))}
      </div>
    )
  }

  if (rows.length === 0) {
    return <div className="rounded-card bg-surface-1 shadow-card">{empty}</div>
  }

  const toggle = (id: string, checked: boolean) =>
    onSelectionChange(checked ? [...selectedIds, id] : selectedIds.filter((s) => s !== id))

  return (
    <div className="flex flex-col gap-4">
      <ul
        className={cn(
          "grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4",
          loading && "opacity-60",
        )}
        aria-busy={loading || undefined}
      >
        {rows.map((file) => {
          const selected = selectedIds.includes(file.id)
          const label = subjectLabel(file)
          const href = subjectHref(file)
          return (
            <li
              key={file.id}
              className={cn(
                "relative flex flex-col gap-4 rounded-card bg-surface-1 p-5 shadow-card transition-shadow",
                selected && "ring-2 ring-brand",
              )}
            >
              <div className="flex items-start justify-between gap-3">
                <FileTypeTile mimeType={file.mimeType} fileName={file.fileName} />
                <Checkbox
                  checked={selected}
                  onChange={(e) => toggle(file.id, e.currentTarget.checked)}
                  aria-label={`Select ${file.fileName}`}
                />
              </div>
              <div className="min-w-0">
                <Link
                  href={`/app/files/${file.id}`}
                  className="block truncate text-[15px] font-semibold text-ink-primary hover:underline"
                  title={file.fileName}
                >
                  {file.fileName}
                </Link>
                <p className="mt-1 text-[12px] tabular-nums text-ink-muted">
                  {formatBytes(file.sizeBytes)} · {new Date(file.createdAt).toLocaleDateString()}
                </p>
              </div>
              <div className="mt-auto min-h-6">
                {label ? (
                  href ? (
                    <Link
                      href={href}
                      className="inline-flex h-6 max-w-full items-center rounded-pill bg-surface-2 px-2.5 text-[12px] font-semibold capitalize text-ink-secondary hover:text-ink-primary hover:underline"
                    >
                      <span className="truncate">{label}</span>
                    </Link>
                  ) : (
                    <span className="inline-flex h-6 max-w-full items-center rounded-pill bg-surface-2 px-2.5 text-[12px] font-semibold capitalize text-ink-secondary">
                      <span className="truncate">{label}</span>
                    </span>
                  )
                ) : (
                  <span className="text-[12px] text-ink-muted">Not attached</span>
                )}
              </div>
            </li>
          )
        })}
      </ul>
      <nav
        aria-label="Gallery pagination"
        className="flex items-center justify-between px-1 text-[12px]"
      >
        <span className="text-ink-muted">{pagination.limit} per page</span>
        <span className="flex items-center gap-1">
          {pagination.cursor !== null ? (
            <Button type="button" variant="outline" size="sm" onClick={() => onPageChange(null)}>
              First page
            </Button>
          ) : null}
          {pagination.nextCursor !== null ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onPageChange(pagination.nextCursor)}
            >
              Next
            </Button>
          ) : null}
        </span>
      </nav>
    </div>
  )
}
