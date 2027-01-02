"use client"

import { useState, useSyncExternalStore } from "react"
import { useQuery } from "@tanstack/react-query"
import { Button, ErrorState, Skeleton } from "@unsealed-crm/ui"
import { ApiError } from "@/lib/api-client"
import { openFile, previewLink } from "./file-links"
import type { StoredFile } from "./types"

const WIDE = "(min-width: 768px)"

function onWidthChange(listener: () => void): () => void {
  const query = window.matchMedia(WIDE)
  query.addEventListener("change", listener)
  return () => query.removeEventListener("change", listener)
}

/**
 * Phones either have no PDF viewer for frames or show the first page only, and
 * there a PDF is better off in a tab of its own.
 */
function canFramePdf(): boolean {
  return navigator.pdfViewerEnabled && window.matchMedia(WIDE).matches
}

/** Shows an image or a PDF. Nothing for other files: `file.preview` says which is which. */
export function FilePreview({
  file,
}: {
  file: Pick<StoredFile, "id" | "fileName"> & { preview: "image" | "pdf" }
}) {
  const framed = useSyncExternalStore(onWidthChange, canFramePdf, () => false)
  if (file.preview === "pdf" && !framed) {
    return (
      <div className="flex flex-col items-start gap-3 rounded-[16px] bg-surface-2 p-4">
        <p className="text-sm text-ink-secondary">This PDF opens in a new tab.</p>
        <Button type="button" variant="outline" onClick={() => void openFile(file.id)}>
          Open PDF
        </Button>
      </div>
    )
  }
  return <ShownInPage key={file.id} file={file} />
}

function ShownInPage({
  file,
}: {
  file: Pick<StoredFile, "id" | "fileName"> & { preview: "image" | "pdf" }
}) {
  const [broken, setBroken] = useState(false)
  const link = useQuery({
    queryKey: ["file-preview", file.id],
    queryFn: () => previewLink(file.id),
    // Every link is different. A new one would load the file again under somebody's eyes.
    staleTime: Infinity,
    gcTime: 0,
    refetchOnReconnect: false,
  })

  if (link.isError || broken) {
    return (
      <ErrorState
        className="rounded-[16px] bg-surface-2"
        message={
          link.error instanceof ApiError
            ? link.error.message
            : "This file could not be shown. Download it instead."
        }
        onRetry={() => {
          setBroken(false)
          void link.refetch()
        }}
      />
    )
  }
  if (!link.data) {
    return <Skeleton className="h-[320px] w-full rounded-[16px]" aria-label="Loading preview" />
  }
  return file.preview === "image" ? (
    <div className="flex justify-center rounded-[16px] bg-surface-2 p-3">
      {/* Straight from the storage: an image service in between would have to be let in first. */}
      <img
        src={link.data.url}
        alt={file.fileName}
        className="max-h-[70vh] max-w-full rounded-[10px] object-contain"
        onError={() => setBroken(true)}
      />
    </div>
  ) : (
    // No `sandbox`: Chromium's PDF viewer does not start in one.
    <iframe
      src={link.data.url}
      title={file.fileName}
      className="h-[70vh] w-full rounded-[16px] bg-surface-2"
    />
  )
}
