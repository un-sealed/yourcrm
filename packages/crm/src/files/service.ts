import { FileEvents, createEvent, getEventBus } from "@unsealed-crm/events"
import { requirePermission, visibleToActor, type PermissionAction } from "@unsealed-crm/permissions"
import {
  FileContentMissingError,
  FileNotFoundError,
  FilePreviewUnavailableError,
  FileSubjectNotFoundError,
  FileTooLargeError,
  FileTypeNotAllowedError,
  StorageFullError,
  UploadFinishedError,
  UploadIncompleteError,
  UploadMismatchError,
} from "./errors"
import {
  cleanFileName,
  downloadTypeOf,
  isProgram,
  mimeTypeOf,
  normalizeMimeType,
  previewOf,
} from "./rules"
import {
  confirmUploadSchema,
  fileQuerySchema,
  startUploadSchema,
  updateFileSchema,
  type FileDto,
  type FileLimits,
  type FileLink,
  type StartedUpload,
} from "./schemas"
import type { FilePatch, FileRecord, FilesServiceContext, FilesServiceDeps } from "./types"

const MB = 1024 * 1024

export const DEFAULT_FILE_LIMITS = { maxFileBytes: 25 * MB, workspaceBytes: 10_240 * MB }

/** An upload has to BEGIN within this time. How long it takes does not matter. */
export const UPLOAD_LINK_SECONDS = 10 * 60
/** Enough to click and to let a slow browser begin, too short to be passed around. */
export const OPEN_LINK_SECONDS = 5 * 60
/** An upload nobody confirmed is kept this long, for another try. */
const UNFINISHED_MS = 24 * 60 * 60_000
/** A file chosen for an email waits this long for the email to be sent. */
const DRAFT_MS = 7 * 24 * 60 * 60_000
/** After this no link works any more and no transfer is still on its way. */
const GIVEN_UP_MS = 60 * 60_000
/** Anybody can send an email. The rest of the space is left for the people who work here. */
const SHARE_FOR_STRANGERS = 0.9

/**
 * Files domain service.
 *
 * An upload takes three steps, and the bytes never pass through us:
 *   1. `startUpload`: permission, size, kind and room are checked, and the
 *      browser gets a link that stores exactly this one file;
 *   2. the browser sends the file to the storage;
 *   3. `confirmUpload`: we look at what arrived. Only now is it a file that
 *      others can see, and only now `file.uploaded` is emitted.
 * A file chosen for an email becomes a draft first. Only the person who is
 * writing can use it or take it back. Sending the email makes it a file.
 *
 * Every method calls `requirePermission()` first. Which files a caller may
 * see is decided by the store (`visibleTo`), by the record a file hangs on.
 * Changes write an audit row. Neither rows nor events nor answers ever contain
 * the storage key.
 */
export function createFilesService(deps: FilesServiceDeps) {
  const events = deps.events ?? getEventBus()
  const limits = deps.limits ?? DEFAULT_FILE_LIMITS
  const now = deps.now ?? (() => new Date())
  const inMs = (ms: number) => new Date(now().getTime() + ms)

  function permit(ctx: FilesServiceContext, action: PermissionAction): void {
    requirePermission({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      role: ctx.role ?? "viewer",
      object: "file",
      action,
    })
  }

  async function visibleFile(
    ctx: FilesServiceContext,
    id: string,
    options: { deleted?: boolean } = {},
  ): Promise<FileRecord> {
    const file = await deps.store.findVisible(ctx.workspaceId, id, {
      ...options,
      visibleTo: visibleToActor(ctx),
    })
    if (!file) throw new FileNotFoundError()
    return file
  }

  /** What somebody may put into an email: a file they can open, or a draft of their own. */
  async function sendableFile(ctx: FilesServiceContext, id: string): Promise<FileRecord> {
    const upload = await deps.store.findUpload(ctx.workspaceId, id, ctx.actorId)
    return upload?.status === "draft" ? upload : visibleFile(ctx, id)
  }

  /** From here on others can see it. Said once per file. */
  async function announce(ctx: FilesServiceContext, file: FileDto): Promise<void> {
    await emit(ctx, FileEvents.FileUploaded, file.id, { after: file })
    await record(ctx, "create", file.id, { after: file })
  }

  /** Nobody can hang a file on a record they could not open. */
  async function assertSubject(
    ctx: FilesServiceContext,
    subject: { subjectType?: string | null; subjectId?: string | null },
  ): Promise<void> {
    const { subjectType, subjectId } = subject
    if (!subjectType || !subjectId) return
    const visibleTo = visibleToActor(ctx)
    if (!(await deps.store.isSubjectVisible(ctx.workspaceId, subjectType, subjectId, visibleTo))) {
      throw new FileSubjectNotFoundError()
    }
  }

  async function record(
    ctx: FilesServiceContext,
    action: string,
    id: string,
    change: { before?: FileDto; after?: FileDto },
  ): Promise<void> {
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action,
      object: "file",
      recordId: id,
      ...change,
      correlationId: ctx.correlationId,
    })
  }

  async function emit(
    ctx: FilesServiceContext,
    event: string,
    id: string,
    change: { before?: FileDto; after?: FileDto },
  ): Promise<void> {
    await events.emit(
      createEvent({
        event,
        workspaceId: ctx.workspaceId,
        actorId: ctx.actorId,
        entityType: "file",
        entityId: id,
        ...change,
        correlationId: ctx.correlationId,
      }),
    )
  }

  async function linkFor(upload: FileRecord): Promise<StartedUpload> {
    const contentType = upload.mimeType ?? normalizeMimeType(null)
    const link = await deps.storage.forWorkspace(upload.workspaceId).signUpload({
      key: upload.storageKey,
      contentType,
      sizeBytes: upload.sizeBytes,
      expiresInSeconds: UPLOAD_LINK_SECONDS,
    })
    return {
      id: upload.id,
      fileName: upload.fileName,
      mimeType: contentType,
      sizeBytes: upload.sizeBytes,
      upload: link,
    }
  }

  /**
   * The stored object behind a file. Rows written before the server chose the
   * keys may name any place, so the storage is asked only about its own.
   */
  function locate(file: FileRecord) {
    const storage = deps.storage.forWorkspace(file.workspaceId)
    if (!storage.owns(file.storageKey)) throw new FileContentMissingError()
    return storage
  }

  async function openLink(
    file: FileRecord,
    disposition: "attachment" | "inline",
  ): Promise<FileLink> {
    const storage = locate(file)
    // A link to nothing would show people an error page of the storage server.
    if (!(await storage.head(file.storageKey))) throw new FileContentMissingError()
    return storage.signDownload({
      key: file.storageKey,
      fileName: file.fileName,
      contentType:
        disposition === "inline" ? normalizeMimeType(file.mimeType) : downloadTypeOf(file.mimeType),
      disposition,
      expiresInSeconds: OPEN_LINK_SECONDS,
    })
  }

  return {
    async list(ctx: FilesServiceContext, rawQuery: unknown) {
      permit(ctx, "read")
      const query = fileQuerySchema.parse(rawQuery)
      // Only admins can delete files, and only they see what was deleted.
      if (query.deleted) permit(ctx, "delete")
      const page = await deps.store.list(ctx.workspaceId, {
        ...query,
        visibleTo: visibleToActor(ctx),
      })
      return { data: page.data.map(toFileDto), pagination: page.pagination }
    },

    async get(ctx: FilesServiceContext, id: string): Promise<FileDto> {
      permit(ctx, "read")
      return toFileDto(await visibleFile(ctx, id))
    },

    /** What fits, so that a screen can say so before anybody waits for an upload. */
    async limits(ctx: FilesServiceContext): Promise<FileLimits> {
      permit(ctx, "read")
      return { ...limits, usedBytes: await deps.store.usedBytes(ctx.workspaceId) }
    },

    async startUpload(ctx: FilesServiceContext, rawInput: unknown): Promise<StartedUpload> {
      permit(ctx, "create")
      const input = startUploadSchema.parse(rawInput)
      const fileName = cleanFileName(input.fileName)
      const mimeType = mimeTypeOf(fileName, input.mimeType)
      if (isProgram(fileName, mimeType)) throw new FileTypeNotAllowedError()
      if (input.sizeBytes > limits.maxFileBytes) {
        throw new FileTooLargeError(input.sizeBytes, limits.maxFileBytes)
      }
      await assertSubject(ctx, input)

      const upload = await deps.store.reserveUpload(
        ctx.workspaceId,
        {
          fileName,
          mimeType,
          sizeBytes: input.sizeBytes,
          storageKey: deps.storage.forWorkspace(ctx.workspaceId).createKey(fileName),
          subjectType: input.subjectType ?? null,
          subjectId: input.subjectId ?? null,
          description: input.description?.trim() || null,
        },
        ctx.actorId,
        { limitBytes: limits.workspaceBytes, discardAfter: inMs(UNFINISHED_MS) },
      )
      if (!upload) throw new StorageFullError(limits.workspaceBytes ?? 0)
      return linkFor(upload)
    },

    /** Another link for the same upload: the first one ran out, or the line broke. */
    async renewUpload(ctx: FilesServiceContext, id: string): Promise<StartedUpload> {
      permit(ctx, "create")
      const upload = await deps.store.findUpload(ctx.workspaceId, id, ctx.actorId)
      if (!upload) throw new FileNotFoundError()
      if (!(await deps.store.extendUpload(ctx.workspaceId, id, inMs(UNFINISHED_MS)))) {
        throw new UploadFinishedError()
      }
      return linkFor(upload)
    },

    /** Look at what arrived. May be called again: the second time changes nothing. */
    async confirmUpload(
      ctx: FilesServiceContext,
      id: string,
      rawInput: unknown = {},
    ): Promise<FileDto> {
      permit(ctx, "create")
      const { forEmail } = confirmUploadSchema.parse(rawInput)
      const upload = await deps.store.findUpload(ctx.workspaceId, id, ctx.actorId)
      if (!upload) throw new FileNotFoundError()
      if (upload.status !== "pending") return toFileDto(await sendableFile(ctx, id))

      const storage = locate(upload)
      const stored = await storage.head(upload.storageKey)
      if (!stored) throw new UploadIncompleteError()
      if (
        stored.sizeBytes !== upload.sizeBytes ||
        normalizeMimeType(stored.contentType) !== upload.mimeType
      ) {
        await storage.remove(upload.storageKey)
        throw new UploadMismatchError()
      }

      const draftUntil = forEmail ? inMs(DRAFT_MS) : null
      const confirmed = await deps.store.confirmUpload(ctx.workspaceId, id, draftUntil)
      // Another call was faster, and did the rest.
      if (!confirmed) return toFileDto(await sendableFile(ctx, id))
      const file = toFileDto(confirmed)
      if (!forEmail) await announce(ctx, file)
      return file
    },

    /**
     * Stop an upload of one's own, or take back a file that was chosen for an
     * email. Fine for one that is already gone.
     */
    async cancelUpload(ctx: FilesServiceContext, id: string): Promise<void> {
      permit(ctx, "create")
      const upload = await deps.store.findUpload(ctx.workspaceId, id, ctx.actorId)
      if (!upload) return
      if (!(await deps.store.giveUp(ctx.workspaceId, id, inMs(GIVEN_UP_MS)))) {
        throw new UploadFinishedError()
      }
      await locate(upload).remove(upload.storageKey)
    },

    async update(ctx: FilesServiceContext, id: string, rawPatch: unknown): Promise<FileDto> {
      permit(ctx, "update")
      const input = updateFileSchema.parse(rawPatch)
      const file = await visibleFile(ctx, id)
      // Whoever reads the email it was sent with can open a file. That is not enough to rename it
      // or to take it off a record of somebody else.
      if (visibleToActor(ctx) !== null) await assertSubject(ctx, file)
      const before = toFileDto(file)
      await assertSubject(ctx, input)
      const patch: FilePatch = {
        ...input,
        ...(input.fileName === undefined ? {} : { fileName: cleanFileName(input.fileName) }),
      }
      if (patch.fileName !== undefined && isProgram(patch.fileName, before.mimeType ?? "")) {
        throw new FileTypeNotAllowedError()
      }
      const updated = await deps.store.update(ctx.workspaceId, id, patch, ctx.actorId)
      if (!updated) throw new FileNotFoundError()
      const after = toFileDto(updated)
      await record(ctx, "update", id, { before, after })
      return after
    },

    /** Into the trash. The stored object stays, so that it can come back. */
    async softDelete(ctx: FilesServiceContext, id: string): Promise<void> {
      permit(ctx, "delete")
      const before = toFileDto(await visibleFile(ctx, id))
      if (!(await deps.store.setDeleted(ctx.workspaceId, id, true, ctx.actorId))) {
        throw new FileNotFoundError()
      }
      await emit(ctx, FileEvents.FileDeleted, id, { before })
      await record(ctx, "delete", id, { before })
    },

    async restore(ctx: FilesServiceContext, id: string): Promise<FileDto> {
      permit(ctx, "update")
      await visibleFile(ctx, id, { deleted: true })
      if (!(await deps.store.setDeleted(ctx.workspaceId, id, false, ctx.actorId))) {
        throw new FileNotFoundError()
      }
      const after = toFileDto(await visibleFile(ctx, id))
      await record(ctx, "restore", id, { after })
      return after
    },

    /** Out of the trash and out of the storage. This cannot be undone. */
    async removeForGood(ctx: FilesServiceContext, id: string): Promise<void> {
      permit(ctx, "admin")
      const file = await visibleFile(ctx, id, { deleted: true })
      // Given up first: somebody who restores it at this moment must not get a name without a file.
      if (!(await deps.store.giveUp(ctx.workspaceId, id, inMs(GIVEN_UP_MS)))) {
        throw new FileNotFoundError()
      }
      await record(ctx, "purge", id, { before: toFileDto(file) })
      const storage = deps.storage.forWorkspace(ctx.workspaceId)
      // Nobody can open it any more. If the storage does not answer, the clean-up removes it later.
      if (storage.owns(file.storageKey))
        await storage.remove(file.storageKey).catch(() => undefined)
    },

    /** A link that saves the file under its own name. */
    async getDownloadUrl(ctx: FilesServiceContext, id: string): Promise<FileLink> {
      permit(ctx, "read")
      return openLink(await visibleFile(ctx, id), "attachment")
    },

    /** A link that shows the file in the browser. Images and PDF only. */
    async getPreviewUrl(ctx: FilesServiceContext, id: string): Promise<FileLink> {
      permit(ctx, "read")
      const file = await visibleFile(ctx, id)
      if (previewOf(file.mimeType) === null) throw new FilePreviewUnavailableError()
      return openLink(file, "inline")
    },

    /**
     * Keep a file that came by itself, with an email. Nobody is asking, so there is no permission
     * to check; who may open it follows from the email, and `attach` is what hangs it there and
     * makes it a file. Null for one we do not keep: a program, too large, no room, or `attach`
     * said that the email has it already. Throws when it could be kept another time.
     */
    async storeReceived(
      workspaceId: string,
      incoming: {
        fileName: string
        mimeType?: string | null
        /** Null when it is larger than `maxBytes`. */
        load: (maxBytes: number) => Promise<Uint8Array | null>
        attach: (file: FileDto) => Promise<boolean>
      },
    ): Promise<FileDto | null> {
      const fileName = cleanFileName(incoming.fileName)
      const mimeType = mimeTypeOf(fileName, incoming.mimeType)
      if (isProgram(fileName, mimeType)) return null
      const content = await incoming.load(limits.maxFileBytes)
      if (!content || content.byteLength === 0) return null

      const storage = deps.storage.forWorkspace(workspaceId)
      const upload = await deps.store.reserveUpload(
        workspaceId,
        {
          fileName,
          mimeType,
          sizeBytes: content.byteLength,
          storageKey: storage.createKey(fileName),
          subjectType: null,
          subjectId: null,
          description: null,
        },
        undefined,
        {
          limitBytes:
            limits.workspaceBytes === null
              ? null
              : Math.floor(limits.workspaceBytes * SHARE_FOR_STRANGERS),
          discardAfter: inMs(UNFINISHED_MS),
        },
      )
      if (!upload) return null
      await storage.put({ key: upload.storageKey, body: content, contentType: mimeType })
      // Until it hangs on the email it is a draft: if we stop here, the clean-up finds it.
      const draft = await deps.store.confirmUpload(workspaceId, upload.id, inMs(UNFINISHED_MS))
      if (!draft) return null
      const file = toFileDto(draft)
      if (!(await incoming.attach(file))) {
        await deps.store.giveUp(workspaceId, file.id, now())
        await storage.remove(upload.storageKey)
        return null
      }
      await events.emit(
        createEvent({
          event: FileEvents.FileUploaded,
          workspaceId,
          actorType: "integration",
          entityType: "file",
          entityId: file.id,
          after: file,
        }),
      )
      return file
    },

    /** The bytes of a file the caller may open, for something the server sends on. */
    async read(
      ctx: FilesServiceContext,
      id: string,
    ): Promise<{ file: FileDto; content: Uint8Array }> {
      permit(ctx, "read")
      const file = await sendableFile(ctx, id)
      const content = await locate(file).get(file.storageKey)
      if (!content) throw new FileContentMissingError()
      return { file: toFileDto(file), content }
    },

    /** For an email somebody is writing. `draft` = nobody else knows the file yet. */
    async getForEmail(ctx: FilesServiceContext, id: string): Promise<FileDto & { draft: boolean }> {
      permit(ctx, "read")
      const file = await sendableFile(ctx, id)
      return { ...toFileDto(file), draft: file.status === "draft" }
    },

    /**
     * The email is stored, and with it these drafts became files of the workspace. One that was
     * deleted since is passed over: the email may be out by now, and an error here would make
     * people send it again.
     */
    async draftsSent(ctx: FilesServiceContext, ids: readonly string[]): Promise<void> {
      permit(ctx, "create")
      const visibleTo = visibleToActor(ctx)
      for (const id of ids) {
        const file = await deps.store.findVisible(ctx.workspaceId, id, { visibleTo })
        if (file) await announce(ctx, toFileDto(file))
      }
    },
  }
}

export type FilesService = ReturnType<typeof createFilesService>

/** Named field by field, so that nothing the server keeps to itself slips out. */
export function toFileDto(file: FileRecord): FileDto {
  return {
    id: file.id,
    workspaceId: file.workspaceId,
    fileName: file.fileName,
    mimeType: file.mimeType,
    sizeBytes: file.sizeBytes,
    preview: previewOf(file.mimeType),
    subjectType: file.subjectType,
    subjectId: file.subjectId,
    attachedTo: file.attachedTo ?? null,
    ownerId: file.ownerId,
    description: file.description,
    createdBy: file.createdBy,
    createdAt: file.createdAt,
    updatedAt: file.updatedAt,
    deletedAt: file.deletedAt,
  }
}
