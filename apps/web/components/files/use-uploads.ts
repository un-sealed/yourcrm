"use client"

import { useEffect, useMemo, useSyncExternalStore } from "react"
import type { FileSubject, StoredFile } from "./types"
import { createUploadQueue, isActive, type UploadItem } from "./upload-queue"

const queue = createUploadQueue()

const NONE: readonly UploadItem[] = []

/** Leaving the site would cut the uploads off. Pages come and go, so this is not tied to one. */
function warnBeforeLeaving(event: BeforeUnloadEvent): void {
  event.preventDefault()
}

queue.subscribe(() => {
  if (queue.isBusy()) window.addEventListener("beforeunload", warnBeforeLeaving)
  else window.removeEventListener("beforeunload", warnBeforeLeaving)
})

export function uploadsRunning(): boolean {
  return queue.isBusy()
}

export type Uploads = {
  /** Waiting, running and failed ones. What has arrived goes to `onUploaded` instead. */
  items: readonly UploadItem[]
  busy: boolean
  add: (files: readonly File[]) => void
  retry: (id: string) => void
  cancel: (id: string) => void
}

/**
 * Uploads that belong to one place in the app. Somebody who leaves the page
 * and comes back finds them again under the same `scope`.
 */
export function useUploads({
  scope,
  subject,
  forEmail,
  onUploaded,
}: {
  scope: string
  subject?: FileSubject
  /** See `UploadSource`. */
  forEmail?: boolean
  onUploaded: (file: StoredFile) => void
}): Uploads {
  const all = useSyncExternalStore(queue.subscribe, queue.items, () => NONE)

  useEffect(() => {
    for (const file of queue.takeDone(scope)) onUploaded(file)
  }, [all, scope, onUploaded])

  const items = useMemo(
    () =>
      all.filter(
        (item) => item.scope === scope && item.state !== "done" && item.state !== "canceled",
      ),
    [all, scope],
  )
  return {
    items,
    busy: items.some(isActive),
    add: (files) =>
      queue.add(
        scope,
        files.map((file) => ({ file, subject, forEmail })),
      ),
    retry: queue.retry,
    cancel: (id) => void queue.cancel(id),
  }
}
