import type {
  FileRecord,
  FilesMaintenanceStore,
  FilesStore,
  FileStorage,
  WorkspaceFileStorage,
} from "./types"

/**
 * Files without a database or a storage server, for tests of this module and
 * of everything that uses it. Import from `@unsealed-crm/crm/src/files/testing`.
 */

export type MemoryFilesStore = FilesStore &
  FilesMaintenanceStore & {
    rows: Map<string, FileRecord & { discardAfter: Date | null }>
    /** The records a file can hang on: who may open them. Absent = nobody. */
    subjects: Map<string, { workspaceId: string; ownerId: string | null }>
    /** Ids of files that hang on an email: everybody may open them. */
    mailed: Set<string>
  }

export function createMemoryFilesStore(): MemoryFilesStore {
  const rows: MemoryFilesStore["rows"] = new Map()
  const subjects: MemoryFilesStore["subjects"] = new Map()
  const mailed: MemoryFilesStore["mailed"] = new Set()
  const inWorkspace = (workspaceId: string, id: string) => {
    const row = rows.get(id)
    return row?.workspaceId === workspaceId ? row : undefined
  }
  const subjectOpen = (workspaceId: string, id: string, visibleTo?: string | null) => {
    const subject = subjects.get(id)
    return subject?.workspaceId === workspaceId && (!visibleTo || subject.ownerId === visibleTo)
  }
  const open = (row: FileRecord, visibleTo?: string | null) =>
    mailed.has(row.id) ||
    (row.subjectId === null
      ? !visibleTo || [row.ownerId, row.createdBy].includes(visibleTo)
      : subjectOpen(row.workspaceId, row.subjectId, visibleTo))
  const visible = (row: FileRecord, options: { visibleTo?: string | null; deleted?: boolean }) =>
    row.status === "ready" &&
    (row.deletedAt !== null) === (options.deleted ?? false) &&
    open(row, options.visibleTo)
  const change = (row: FileRecord, patch: Partial<FileRecord & { discardAfter: Date | null }>) => ({
    ...Object.assign(row, patch, { updatedAt: new Date() }),
  })

  return {
    rows,
    subjects,
    mailed,
    list: async (workspaceId, query) => {
      const limit = query.limit ?? 25
      const found = [...rows.values()]
        .filter((row) => row.workspaceId === workspaceId && visible(row, query))
        .filter((row) => !query.subjectId || row.subjectId === query.subjectId)
        .filter((row) => !query.query || row.fileName.includes(query.query))
        .reverse()
      const start = query.cursor ? found.findIndex((row) => row.id === query.cursor) + 1 : 0
      const data = found.slice(start, start + limit)
      const more = found.length > start + limit
      return { data, pagination: { nextCursor: more ? (data.at(-1)?.id ?? null) : null, limit } }
    },
    findVisible: async (workspaceId, id, options) => {
      const row = inWorkspace(workspaceId, id)
      return row && visible(row, options) ? { ...row } : null
    },
    isSubjectVisible: async (workspaceId, _type, id, visibleTo) =>
      subjectOpen(workspaceId, id, visibleTo),
    usedBytes: async (workspaceId) =>
      [...rows.values()]
        .filter((row) => row.workspaceId === workspaceId)
        .reduce((total, row) => total + row.sizeBytes, 0),
    async reserveUpload(workspaceId, input, actorId, { limitBytes, discardAfter }) {
      const used = await this.usedBytes(workspaceId)
      if (limitBytes !== null && used + input.sizeBytes > limitBytes) return null
      const created = new Date()
      const row = {
        id: crypto.randomUUID(),
        workspaceId,
        ...input,
        status: "pending" as const,
        subjectType: input.subjectType ?? null,
        subjectId: input.subjectId ?? null,
        ownerId: null,
        description: input.description ?? null,
        createdBy: actorId ?? null,
        createdAt: created,
        updatedAt: created,
        deletedAt: null,
        discardAfter,
      }
      rows.set(row.id, row)
      return { ...row }
    },
    findUpload: async (workspaceId, id, actorId) => {
      const row = inWorkspace(workspaceId, id)
      const mine = row?.createdBy === actorId && row.status !== "canceled" && !row.deletedAt
      return row && mine ? { ...row } : null
    },
    extendUpload: async (workspaceId, id, discardAfter) => {
      const row = inWorkspace(workspaceId, id)
      if (row?.status !== "pending") return false
      change(row, { discardAfter })
      return true
    },
    confirmUpload: async (workspaceId, id, draftUntil) => {
      const row = inWorkspace(workspaceId, id)
      if (row?.status !== "pending") return null
      return change(row, { status: draftUntil ? "draft" : "ready", discardAfter: draftUntil })
    },
    giveUp: async (workspaceId, id, discardAfter) => {
      const row = inWorkspace(workspaceId, id)
      if (!row || (!["pending", "draft"].includes(row.status) && !row.deletedAt)) return false
      change(row, { status: "canceled", sizeBytes: 0, discardAfter })
      return true
    },
    update: async (workspaceId, id, patch) => {
      const row = inWorkspace(workspaceId, id)
      return row?.status === "ready" && !row.deletedAt ? change(row, patch) : null
    },
    setDeleted: async (workspaceId, id, deleted) => {
      const row = inWorkspace(workspaceId, id)
      if (row?.status !== "ready" || (row.deletedAt !== null) === deleted) return false
      change(row, { deletedAt: deleted ? new Date() : null })
      return true
    },
    listRemovable: async (kind, before, limit) =>
      [...rows.values()]
        .filter((row) => {
          const since = kind === "deleted-files" ? row.deletedAt : row.discardAfter
          return (kind === "deleted-files" || row.status !== "ready") && since && since < before
        })
        .slice(0, limit),
    purge: async (workspaceId, id) => {
      const row = inWorkspace(workspaceId, id)
      return row && (row.deletedAt || row.status !== "ready") ? rows.delete(id) : false
    },
  }
}

export type MemoryFileStorage = FileStorage & {
  objects: Map<string, { body: Uint8Array; contentType: string }>
  /** What a browser does with an upload link. Like the real one, refuses another size or type. */
  receive(upload: { url: string; headers: Record<string, string> }, body: Uint8Array): boolean
}

export function createMemoryFileStorage(): MemoryFileStorage {
  const objects: MemoryFileStorage["objects"] = new Map()
  const inSeconds = (seconds: number) => new Date(Date.now() + seconds * 1_000)

  return {
    objects,
    receive(upload, body) {
      const { pathname, searchParams } = new URL(upload.url)
      const contentType = upload.headers["content-type"] ?? ""
      if (searchParams.get("size") !== String(body.length)) return false
      if (searchParams.get("type") !== contentType) return false
      objects.set(pathname.slice(1), { body, contentType })
      return true
    },
    forWorkspace(workspaceId): WorkspaceFileStorage {
      const owns = (key: string) => key.startsWith(`${workspaceId}/`) && !key.includes("..")
      const checked = (key: string) => {
        if (!owns(key)) throw new Error("storage: this key does not belong to the workspace")
        return key
      }
      const link = (key: string, query: Record<string, string>) =>
        `https://storage.test/${checked(key)}?${new URLSearchParams(query).toString()}`
      return {
        owns,
        createKey: () => `${workspaceId}/${crypto.randomUUID()}/file`,
        signUpload: async ({ key, contentType, sizeBytes, expiresInSeconds }) => ({
          url: link(key, { size: String(sizeBytes), type: contentType }),
          method: "PUT",
          headers: { "content-type": contentType },
          expiresAt: inSeconds(expiresInSeconds),
        }),
        signDownload: async ({ key, fileName, contentType, disposition, expiresInSeconds }) => ({
          url: link(key, { disposition, name: fileName, type: contentType }),
          expiresAt: inSeconds(expiresInSeconds),
        }),
        head: async (key) => {
          const found = objects.get(checked(key))
          return found ? { sizeBytes: found.body.length, contentType: found.contentType } : null
        },
        get: async (key) => objects.get(checked(key))?.body ?? null,
        put: async ({ key, body, contentType }) => {
          objects.set(checked(key), { body, contentType })
        },
        remove: async (key) => {
          objects.delete(checked(key))
        },
      }
    },
  }
}
