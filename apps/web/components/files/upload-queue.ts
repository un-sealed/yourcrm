import type { StoredFile } from "./types"
import { createUpload, UploadError, type Upload, type UploadSource } from "./upload-client"

/**
 * Uploads of this tab, a few at a time. Lives outside of any page, so they go
 * on while people look at something else. Plain TypeScript: `use-uploads.ts`
 * ties it to React.
 */

export type UploadItem = {
  id: string
  /** Where it was started: each place shows its own. */
  scope: string
  fileName: string
  mimeType: string | null
  sizeBytes: number
  state: "waiting" | "uploading" | "checking" | "failed" | "canceled" | "done"
  sentBytes: number
  /** Why it failed, for people. */
  problem: string | null
  canRetry: boolean
  file: StoredFile | null
}

export type UploadQueue = ReturnType<typeof createUploadQueue>

/** More would only make each of them slower, and links run out while they wait. */
const AT_ONCE = 3

export function isActive(item: UploadItem): boolean {
  return item.state === "waiting" || item.state === "uploading" || item.state === "checking"
}

export function createUploadQueue(
  create: (source: UploadSource) => Upload = createUpload,
  atOnce: number = AT_ONCE,
) {
  let items: readonly UploadItem[] = []
  const uploads = new Map<string, Upload>()
  const listeners = new Set<() => void>()

  function publish(next: readonly UploadItem[]): void {
    items = next
    for (const listener of listeners) listener()
  }

  function change(id: string, patch: Partial<UploadItem>): void {
    if (!items.some((item) => item.id === id)) return
    publish(items.map((item) => (item.id === id ? { ...item, ...patch } : item)))
  }

  function drop(ids: ReadonlySet<string>): void {
    for (const id of ids) uploads.delete(id)
    publish(items.filter((item) => !ids.has(item.id)))
  }

  const stateOf = (id: string) => items.find((item) => item.id === id)?.state

  function startWaiting(): void {
    const running = items.filter((item) => isActive(item) && item.state !== "waiting").length
    const waiting = items.filter((item) => item.state === "waiting")
    for (const item of waiting.slice(0, Math.max(0, atOnce - running))) void run(item.id)
  }

  async function run(id: string): Promise<void> {
    const upload = uploads.get(id)
    if (!upload) return
    change(id, { state: "uploading", sentBytes: 0, problem: null })
    try {
      const file = await upload.run(({ phase, sentBytes }) => {
        if (stateOf(id) !== "canceled") change(id, { state: phase, sentBytes })
      })
      change(id, { state: "done", file })
    } catch (error) {
      if (stateOf(id) !== "canceled") {
        change(id, {
          state: "failed",
          problem:
            error instanceof UploadError
              ? error.message
              : "Something went wrong. Please try again.",
          canRetry: !(error instanceof UploadError) || error.canRetry,
        })
      }
    }
    startWaiting()
  }

  return {
    subscribe(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    items: (): readonly UploadItem[] => items,

    isBusy: (): boolean => items.some(isActive),

    add(scope: string, sources: readonly UploadSource[]): void {
      const added = sources.map((source): UploadItem => {
        const id = crypto.randomUUID()
        uploads.set(id, create(source))
        return {
          id,
          scope,
          fileName: source.file.name,
          mimeType: source.file.type === "" ? null : source.file.type,
          sizeBytes: source.file.size,
          state: "waiting",
          sentBytes: 0,
          problem: null,
          canRetry: false,
          file: null,
        }
      })
      publish([...items, ...added])
      startWaiting()
    },

    retry(id: string): void {
      if (stateOf(id) !== "failed") return
      change(id, { state: "waiting", problem: null })
      startWaiting()
    },

    /** Also takes a failed one off the list, and gives back the room it was holding. */
    async cancel(id: string): Promise<void> {
      const upload = uploads.get(id)
      if (!upload) return
      change(id, { state: "canceled" })
      startWaiting()
      const file = await upload.cancel()
      // Too late to stop it: then the file is there, and people should see that.
      if (file) change(id, { state: "done", file })
      else if (stateOf(id) === "canceled") drop(new Set([id]))
    },

    /** Hands over what has arrived since the last call. */
    takeDone(scope: string): StoredFile[] {
      const done = items.filter((item) => item.scope === scope && item.state === "done")
      if (done.length > 0) drop(new Set(done.map((item) => item.id)))
      return done.flatMap((item) => (item.file ? [item.file] : []))
    },
  }
}
