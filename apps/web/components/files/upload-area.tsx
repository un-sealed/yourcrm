"use client"

import { useEffect, useId, useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Button, cn } from "@unsealed-crm/ui"
import { apiFetch } from "@/lib/api-client"
import { Icon } from "@/components/page"
import { FileTypeTile } from "./file-tile"
import { formatBytes, type FileLimits, type FileSubject, type StoredFile } from "./types"
import type { UploadItem } from "./upload-queue"
import { useUploads, type Uploads } from "./use-uploads"

const UPLOAD_ICON = <path d="M12 16V4M7 9l5-5 5 5M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />

/** Largest file, space used and space there is. Shared by every place that shows them. */
export function useFileLimits() {
  return useQuery({
    queryKey: ["files", "limits"],
    queryFn: ({ signal }) => apiFetch<FileLimits>("/api/v1/files/limits", { signal }),
  })
}

/** A dropped folder looks like a file until somebody tries to read it. */
function dropped(transfer: DataTransfer): { files: File[]; folders: boolean } {
  const files: File[] = []
  let folders = false
  for (const item of Array.from(transfer.items)) {
    if (item.kind !== "file") continue
    if (item.webkitGetAsEntry?.()?.isDirectory) folders = true
    else {
      const file = item.getAsFile()
      if (file) files.push(file)
    }
  }
  return { files, folders }
}

/** Without this, a file that misses the area by an inch replaces the whole app. */
function useSafeDrops(): void {
  useEffect(() => {
    const keepPage = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault()
    }
    window.addEventListener("dragover", keepPage)
    window.addEventListener("drop", keepPage)
    return () => {
      window.removeEventListener("dragover", keepPage)
      window.removeEventListener("drop", keepPage)
    }
  }, [])
}

type AreaProps = {
  label?: string
  /** Instead of the largest size a file may have. */
  hint?: string
  /** Says what is wrong with these files, or null when they may be added. */
  check?: (files: readonly File[]) => string | null
  className?: string
}

/**
 * Uploads to one place. On its own, so that the many steps of a progress bar
 * draw nothing but this area again.
 */
export function FileUploads({
  scope,
  subject,
  onUploaded,
  ...area
}: AreaProps & {
  scope: string
  subject?: FileSubject
  onUploaded: (file: StoredFile) => void
}) {
  return <UploadArea uploads={useUploads({ scope, subject, onUploaded })} {...area} />
}

/**
 * Choose or drop files, and watch them go up. The list of files that are
 * already there belongs to the page around it.
 */
export function UploadArea({
  uploads,
  label = "Choose files",
  hint,
  check,
  className,
}: AreaProps & { uploads: Uploads }) {
  const input = useRef<HTMLInputElement>(null)
  const hintId = useId()
  const [over, setOver] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const limits = useFileLimits()
  useSafeDrops()

  const add = (files: readonly File[], folders = false) => {
    const refusal = files.length === 0 ? null : (check?.(files) ?? null)
    setProblem(
      refusal ?? (folders ? "Folders cannot be added. Choose the files in them instead." : null),
    )
    if (files.length > 0 && refusal === null) uploads.add(files)
  }

  const size =
    hint ??
    (limits.data ? `Up to ${formatBytes(limits.data.maxFileBytes)} per file.` : "Several at once.")

  return (
    <div className={cn("flex flex-col gap-3", className)}>
      <div
        data-testid="upload-area"
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return
          event.preventDefault()
          event.dataTransfer.dropEffect = "copy"
          setOver(true)
        }}
        onDragLeave={(event) => {
          // Moving over the button inside is not leaving.
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false)
        }}
        onDrop={(event) => {
          event.preventDefault()
          setOver(false)
          const { files, folders } = dropped(event.dataTransfer)
          add(files, folders)
        }}
        className={cn(
          "flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[16px] border border-dashed border-border-strong p-3 transition-colors",
          over ? "bg-volt/25" : "bg-surface-2",
        )}
      >
        <Button
          type="button"
          variant="outline"
          aria-describedby={hintId}
          onClick={() => input.current?.click()}
        >
          <Icon className="h-4 w-4">{UPLOAD_ICON}</Icon>
          {label}
        </Button>
        <p id={hintId} className="min-w-0 text-[13px] text-ink-secondary">
          {/* Nobody drags files with a finger. */}
          <span className="[@media(pointer:coarse)]:hidden">Or drop them here. </span>
          {size}
        </p>
        <input
          ref={input}
          type="file"
          multiple
          hidden
          tabIndex={-1}
          aria-label={label}
          onChange={(event) => {
            add(Array.from(event.currentTarget.files ?? []))
            // Choosing the same file again has to count as a change.
            event.currentTarget.value = ""
          }}
        />
      </div>
      {problem !== null ? (
        <p role="alert" className="text-[13px] font-medium text-bad">
          {problem}
        </p>
      ) : null}
      {uploads.items.length > 0 ? (
        <ul className="flex flex-col gap-2" aria-label="Uploads">
          {uploads.items.map((item) => (
            <UploadRow
              key={item.id}
              item={item}
              onRetry={() => uploads.retry(item.id)}
              onCancel={() => uploads.cancel(item.id)}
            />
          ))}
        </ul>
      ) : null}
    </div>
  )
}

function progressText(item: UploadItem): string {
  if (item.state === "waiting") return "Waiting"
  if (item.state === "checking") return "Checking"
  return `${formatBytes(item.sentBytes)} of ${formatBytes(item.sizeBytes)}`
}

function UploadRow({
  item,
  onRetry,
  onCancel,
}: {
  item: UploadItem
  onRetry: () => void
  onCancel: () => void
}) {
  const failed = item.state === "failed"
  const percent = Math.min(100, Math.floor((item.sentBytes / Math.max(1, item.sizeBytes)) * 100))
  return (
    // On a phone two buttons go below: next to them the reason would be one word wide.
    <li className="flex flex-wrap items-start gap-3 rounded-[16px] bg-surface-2 p-3">
      <FileTypeTile mimeType={item.mimeType} fileName={item.fileName} size="sm" />
      <div className="min-w-36 flex-1">
        <p className="truncate text-[13px] font-semibold text-ink-primary" title={item.fileName}>
          {item.fileName}
        </p>
        {failed ? (
          <p role="alert" className="mt-0.5 text-[12.5px] text-bad">
            {item.problem}
          </p>
        ) : (
          <>
            <div
              role="progressbar"
              aria-label={`Uploading ${item.fileName}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              aria-valuetext={progressText(item)}
              className="mt-2 h-1.5 overflow-hidden rounded-full bg-border"
            >
              <div
                className="h-full rounded-full bg-brand transition-[width] duration-150"
                style={{ width: `${percent}%` }}
              />
            </div>
            <p className="mt-1 text-[12px] tabular-nums text-ink-muted">{progressText(item)}</p>
          </>
        )}
      </div>
      <div className="ml-auto flex shrink-0 gap-1">
        {failed && item.canRetry ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onRetry}
            aria-label={`Try ${item.fileName} again`}
          >
            Try again
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onCancel}
          aria-label={failed ? `Remove ${item.fileName}` : `Cancel ${item.fileName}`}
        >
          {failed ? "Remove" : "Cancel"}
        </Button>
      </div>
    </li>
  )
}
