import { loadEnv } from "@unsealed-crm/config"
import { createFilesService, type FilesService } from "@unsealed-crm/crm/src/files"
import { getDb, writeAudit } from "@unsealed-crm/database"
import { createFilesRepository } from "@unsealed-crm/database/src/repositories/files-repository"
import { getEventBus } from "@unsealed-crm/events"
import { StorageService, storageConfigFromEnv } from "@unsealed-crm/storage"
import { lazyService } from "./lazy"

/** The file storage of this process. One for everything, because each has its own connections. */
export const getStorage = lazyService(() => new StorageService(storageConfigFromEnv(loadEnv())))

const MB = 1024 * 1024

/**
 * The one wiring of stored files, in the API and in the worker. Email uses it
 * too, for what people attach and for what arrives.
 */
export function createDefaultFilesService(): FilesService {
  const db = getDb()
  const repository = createFilesRepository()
  const env = loadEnv()
  return createFilesService({
    limits: {
      maxFileBytes: env.STORAGE_MAX_FILE_MB * MB,
      workspaceBytes:
        env.STORAGE_WORKSPACE_LIMIT_MB === 0 ? null : env.STORAGE_WORKSPACE_LIMIT_MB * MB,
    },
    storage: getStorage(),
    store: {
      list: (workspaceId, query) => repository.search(db, { ...query, workspaceId }),
      findVisible: (workspaceId, id, options) =>
        repository.findVisible(db, workspaceId, id, options),
      isSubjectVisible: (workspaceId, type, id, visibleTo) =>
        repository.isSubjectVisible(db, workspaceId, type, id, visibleTo),
      usedBytes: (workspaceId) => repository.usedBytes(db, workspaceId),
      reserveUpload: (workspaceId, input, actorId, options) =>
        repository.reserveUpload(db, workspaceId, input, actorId, options),
      findUpload: (workspaceId, id, actorId) => repository.findUpload(db, workspaceId, id, actorId),
      extendUpload: (workspaceId, id, discardAfter) =>
        repository.extendUpload(db, workspaceId, id, discardAfter),
      confirmUpload: (workspaceId, id, draftUntil) =>
        repository.confirmUpload(db, workspaceId, id, draftUntil),
      giveUp: (workspaceId, id, discardAfter) =>
        repository.giveUp(db, workspaceId, id, discardAfter),
      update: (workspaceId, id, patch, actorId) =>
        repository.update(db, workspaceId, id, patch, actorId),
      setDeleted: (workspaceId, id, deleted, actorId) =>
        repository.setDeleted(db, workspaceId, id, deleted, actorId),
    },
    audit: async (input) => {
      await writeAudit(db, { ...input, source: input.source ?? "user" })
    },
    events: getEventBus(),
  })
}

export const getFilesService = lazyService(() => createDefaultFilesService())
