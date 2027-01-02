import type { ServiceContext } from "../index"
import type { AuditWriter, EventEmitter, RecordVisibilityFilter } from "../ports"
import type { FileQuery, FileSubjectType } from "./schemas"

/**
 * Files service ports.
 *
 * `@unsealed-crm/crm` has no database dependency, so the service depends on
 * these shapes. The API layer binds them to `files-repository.ts`, `writeAudit`
 * and `StorageService`; `testing.ts` has versions that live in memory.
 */

/** A stored file as the server knows it. `storageKey` never leaves the server. */
export type FileRecord = {
  id: string
  workspaceId: string
  fileName: string
  mimeType: string | null
  sizeBytes: number
  storageKey: string
  status: "pending" | "draft" | "ready" | "canceled"
  subjectType: string | null
  subjectId: string | null
  ownerId: string | null
  description: string | null
  createdBy: string | null
  createdAt: Date
  updatedAt: Date
  deletedAt: Date | null
  attachedTo?: { type: FileSubjectType | "email"; id: string; name: string } | null
}

export type FileRecordPage = {
  data: FileRecord[]
  pagination: { nextCursor: string | null; limit: number }
}

export type NewFileRecord = {
  fileName: string
  mimeType: string
  sizeBytes: number
  storageKey: string
  subjectType?: string | null
  subjectId?: string | null
  description?: string | null
}

export type FilePatch = {
  fileName?: string
  ownerId?: string | null
  description?: string | null
  subjectType?: string | null
  subjectId?: string | null
}

/**
 * Who may see which file is decided by the store, in one place for lists and
 * single files: access follows the record the file hangs on. `visibleTo` is
 * the actor whose records may be seen, null = everybody's.
 */
export type FilesStore = {
  list(workspaceId: string, query: FileQuery & RecordVisibilityFilter): Promise<FileRecordPage>
  findVisible(
    workspaceId: string,
    id: string,
    options: RecordVisibilityFilter & { deleted?: boolean },
  ): Promise<FileRecord | null>
  isSubjectVisible(
    workspaceId: string,
    subjectType: string,
    subjectId: string,
    visibleTo: string | null,
  ): Promise<boolean>
  usedBytes(workspaceId: string): Promise<number>
  /** Null when the workspace has no room. Safe when several uploads start at once. */
  reserveUpload(
    workspaceId: string,
    input: NewFileRecord,
    actorId: string | undefined,
    options: { limitBytes: number | null; discardAfter: Date },
  ): Promise<FileRecord | null>
  /** An upload of this person, confirmed or not. */
  findUpload(workspaceId: string, id: string, actorId: string): Promise<FileRecord | null>
  extendUpload(workspaceId: string, id: string, discardAfter: Date): Promise<boolean>
  /**
   * Null when somebody else was faster: only one caller turns an upload into a
   * file, or into a draft that waits for its email until `draftUntil`. Storing
   * that email makes the draft a file.
   */
  confirmUpload(
    workspaceId: string,
    id: string,
    draftUntil: Date | null,
  ): Promise<FileRecord | null>
  /**
   * Nobody sees it or pays for it any more: a canceled upload, a draft, or a
   * file leaving the trash for good. False for a file in use.
   */
  giveUp(workspaceId: string, id: string, discardAfter: Date): Promise<boolean>
  update(
    workspaceId: string,
    id: string,
    patch: FilePatch,
    actorId?: string,
  ): Promise<FileRecord | null>
  setDeleted(workspaceId: string, id: string, deleted: boolean, actorId?: string): Promise<boolean>
}

/** What the clean-up job needs, for all workspaces. */
export type FilesMaintenanceStore = {
  listRemovable(
    kind: "unfinished-uploads" | "deleted-files",
    before: Date,
    limit: number,
  ): Promise<Array<Pick<FileRecord, "id" | "workspaceId" | "storageKey" | "status">>>
  giveUp: FilesStore["giveUp"]
  purge(workspaceId: string, id: string): Promise<boolean>
}

/** The part of the bucket of one workspace: `WorkspaceStorage` of `@unsealed-crm/storage`. */
export type WorkspaceFileStorage = {
  createKey(fileName: string): string
  owns(key: string): boolean
  signUpload(input: {
    key: string
    contentType: string
    sizeBytes: number
    expiresInSeconds: number
  }): Promise<{ url: string; method: "PUT"; headers: Record<string, string>; expiresAt: Date }>
  signDownload(input: {
    key: string
    fileName: string
    contentType: string
    disposition: "attachment" | "inline"
    expiresInSeconds: number
  }): Promise<{ url: string; expiresAt: Date }>
  head(key: string): Promise<{ sizeBytes: number; contentType: string | null } | null>
  get(key: string): Promise<Uint8Array | null>
  put(input: { key: string; body: Uint8Array; contentType: string }): Promise<void>
  remove(key: string): Promise<void>
}

export type FileStorage = { forWorkspace(workspaceId: string): WorkspaceFileStorage }

/** Structural mirror of `WriteAuditInput` (no database import here). */
export type FileAuditInput = {
  workspaceId: string
  actorId?: string | null
  action: string
  object: string
  recordId?: string | null
  before?: unknown
  after?: unknown
  correlationId?: string | null
  source?: "user" | "automation" | "ai" | "integration" | "mcp"
}

export type FilesServiceContext = ServiceContext

export type FilesServiceDeps = {
  store: FilesStore
  storage: FileStorage
  audit: AuditWriter<FileAuditInput>
  events?: EventEmitter
  /** Defaults: 25 MB a file, 10 GB a workspace. */
  limits?: { maxFileBytes: number; workspaceBytes: number | null }
  /** Injectable clock for tests. */
  now?: () => Date
}
