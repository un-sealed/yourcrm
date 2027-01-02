import type { FileStorage, FilesMaintenanceStore } from "./types"

export type FilesMaintenanceDeps = {
  store: FilesMaintenanceStore
  storage: FileStorage
  now?: () => Date
}

export type FilesMaintenanceResult = { removed: number; failed: number }

/**
 * The clean-up of stored files, for a scheduled job. It works for all
 * workspaces and has no caller, so nothing in an API route may use it.
 *
 * The object goes first and its row after it. If the storage does not answer,
 * the row stays and the next run tries again: an object without a row could
 * never be found again. Running twice at once does no harm.
 */
export function createFilesMaintenance(deps: FilesMaintenanceDeps) {
  async function remove(
    kind: "unfinished-uploads" | "deleted-files",
    before: Date,
    limit: number,
  ): Promise<FilesMaintenanceResult> {
    const result = { removed: 0, failed: 0 }
    for (const file of await deps.store.listRemovable(kind, before, limit)) {
      try {
        const storage = deps.storage.forWorkspace(file.workspaceId)
        // A row from before the server chose the keys may name somebody else's file.
        if (storage.owns(file.storageKey)) await storage.remove(file.storageKey)
        await deps.store.purge(file.workspaceId, file.id)
        result.removed += 1
      } catch {
        result.failed += 1
      }
    }
    return result
  }

  return {
    /** Uploads that were begun and never confirmed, and canceled ones. Hourly is often enough. */
    removeUnfinishedUploads: (options: { limit?: number } = {}) =>
      remove("unfinished-uploads", (deps.now ?? (() => new Date()))(), options.limit ?? 500),

    /** Files that went into the trash before `deletedBefore`, for good. */
    purgeDeletedFiles: (options: { deletedBefore: Date; limit?: number }) =>
      remove("deleted-files", options.deletedBefore, options.limit ?? 500),
  }
}

export type FilesMaintenance = ReturnType<typeof createFilesMaintenance>
