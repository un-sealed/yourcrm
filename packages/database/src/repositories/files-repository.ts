import {
  and,
  eq,
  exists,
  ilike,
  inArray,
  isNotNull,
  isNull,
  like,
  lt,
  ne,
  notExists,
  or,
  type SQL,
  sql,
} from "drizzle-orm"
import type { PgColumn, PgTable } from "drizzle-orm/pg-core"
import type { Database } from "../client"
import { companies } from "../schema/companies"
import { deals } from "../schema/deals"
import { emailAttachments, emailMessages, emailThreads } from "../schema/email"
import {
  FILE_SUBJECT_TYPES,
  files,
  isFileSubjectType,
  type File as FileRow,
  type FileSubjectType,
  type NewFile,
} from "../schema/files"
import { people } from "../schema/people"
import { tickets } from "../schema/support"
import { ownedBy } from "./base-repository"
import { isUuid, keyset } from "./keyset"

/** A file the server is about to receive, or has received itself. */
export type CreateFileInput = {
  fileName: string
  mimeType?: string | null
  sizeBytes: number
  /** Made by `WorkspaceStorage.createKey`, never by a client. */
  storageKey: string
  subjectType?: string | null
  subjectId?: string | null
  ownerId?: string | null
  description?: string | null
}

export type UpdateFileInput = Partial<
  Pick<NewFile, "fileName" | "subjectType" | "subjectId" | "ownerId" | "description">
>

/** What a file hangs on, by name. An email stands for the files sent or received with it. */
export type FileAttachedTo = { type: FileSubjectType | "email"; id: string; name: string }

export type FileWithRecord = FileRow & { attachedTo: FileAttachedTo | null }

/** Who is looking: `visibleTo` is the actor whose records may be seen, null = everybody's. */
type Viewer = { workspaceId: string; visibleTo?: string | null }

export type SearchFilesOptions = Viewer & {
  limit?: number
  cursor?: string
  order?: "asc" | "desc"
  query?: string
  /** One type, or all of one kind: `image/*`. */
  mimeType?: string
  subjectType?: string
  subjectId?: string
  /** The trash instead of the files. */
  deleted?: boolean
}

/** Trimmed, non-empty file name (max 255, mirrors the column). */
export function normalizeFileName(value: string): string {
  const trimmed = value.trim().replace(/\s+/g, " ")
  if (trimmed.length === 0) throw new Error("files.create: fileName must not be empty")
  if (trimmed.length > 255) throw new Error("files.create: fileName must be at most 255 characters")
  return trimmed
}

function toFileValues(input: CreateFileInput | UpdateFileInput): Partial<NewFile> {
  const values: Partial<NewFile> = {}
  if (input.fileName !== undefined) values.fileName = normalizeFileName(input.fileName)
  if (input.subjectType !== undefined) {
    if (input.subjectType !== null && !isFileSubjectType(input.subjectType)) {
      throw new Error("files: a file cannot hang on this kind of record")
    }
    values.subjectType = input.subjectType
  }
  if (input.subjectId !== undefined) values.subjectId = input.subjectId
  if (input.ownerId !== undefined) values.ownerId = input.ownerId
  if (input.description !== undefined) values.description = input.description
  return values
}

type RecordTable = PgTable & { id: PgColumn; workspaceId: PgColumn; deletedAt: PgColumn }

/** The records a file can hang on: whose they are, and the name people know them by. */
const RECORDS: Record<
  FileSubjectType,
  { table: RecordTable; owners: PgColumn[] | null; name: SQL<string> }
> = {
  person: {
    table: people,
    owners: [people.ownerId, people.createdBy],
    name: sql<string>`concat_ws(' ', ${people.firstName}, ${people.lastName})`,
  },
  company: {
    table: companies,
    owners: [companies.ownerId, companies.createdBy],
    name: sql<string>`${companies.name}`,
  },
  deal: {
    table: deals,
    owners: [deals.ownerId, deals.createdBy],
    name: sql<string>`${deals.name}`,
  },
  // Every member may open every ticket: see the support service.
  ticket: { table: tickets, owners: null, name: sql<string>`${tickets.subject}` },
}

/** Live records of one kind that the viewer may open: the rule of the record's own screens. */
function openRecords(type: FileSubjectType, { workspaceId, visibleTo }: Viewer): SQL | undefined {
  const { table, owners } = RECORDS[type]
  return and(
    eq(table.workspaceId, workspaceId),
    isNull(table.deletedAt),
    visibleTo && owners ? ownedBy(owners, visibleTo) : undefined,
  )
}

/**
 * The stored files of a workspace, and the one place that says who may see
 * which of them (`accessible`). Uploads that were not confirmed yet are only
 * reachable through the functions with `Upload` in their name.
 */
export function createFilesRepository() {
  /**
   * Access to a file follows access to what it hangs on:
   *  - a record (person, company, deal, ticket): whoever may open the record,
   *    as long as it is not in the trash itself;
   *  - an email it was sent or received with: everybody who reads the mailbox,
   *    which today is every member;
   *  - nothing: like a record of its own, its owner and whoever uploaded it.
   * The SQL side of `recordScopeFor` in @unsealed-crm/permissions.
   */
  function accessible(db: Database, viewer: Viewer): SQL | undefined {
    const { workspaceId, visibleTo } = viewer
    const onRecord = FILE_SUBJECT_TYPES.map((type) => {
      const { table } = RECORDS[type]
      const record = db
        .select({ found: sql`1` })
        .from(table)
        .where(
          and(
            eq(table.workspaceId, workspaceId),
            eq(table.id, files.subjectId),
            openRecords(type, viewer),
          ),
        )
      return and(eq(files.subjectType, type), exists(record))
    })
    const email = db
      .select({ found: sql`1` })
      .from(emailAttachments)
      .innerJoin(
        emailMessages,
        and(
          eq(emailMessages.id, emailAttachments.emailMessageId),
          eq(emailMessages.workspaceId, workspaceId),
          isNull(emailMessages.deletedAt),
        ),
      )
      .innerJoin(
        emailThreads,
        and(
          eq(emailThreads.id, emailMessages.threadId),
          eq(emailThreads.workspaceId, workspaceId),
          isNull(emailThreads.deletedAt),
        ),
      )
      .where(
        and(eq(emailAttachments.fileId, files.id), eq(emailAttachments.workspaceId, workspaceId)),
      )
    const loose = and(
      isNull(files.subjectType),
      visibleTo ? ownedBy([files.ownerId, files.createdBy], visibleTo) : undefined,
    )
    return or(loose, ...onRecord, exists(email))
  }

  /**
   * Logos and other pictures in the text of an email. They can be opened from
   * that email. In a list of files, every signature would add another
   * `image001.png`. One that somebody hung on a record is a file like any other.
   */
  function shownInsideEmail(db: Database, workspaceId: string) {
    return db
      .select({ found: sql`1` })
      .from(emailAttachments)
      .where(
        and(
          eq(emailAttachments.fileId, files.id),
          eq(emailAttachments.workspaceId, workspaceId),
          eq(emailAttachments.isInline, true),
        ),
      )
  }

  /**
   * What the files of one page hang on, by the name people know it by. A record
   * the viewer may not open stays unnamed: its file can still be in front of
   * them, because it was also sent with an email.
   */
  async function withRecords(
    db: Database,
    viewer: Viewer,
    rows: FileRow[],
  ): Promise<FileWithRecord[]> {
    const { workspaceId } = viewer
    const attachedTo = new Map<string, FileAttachedTo>()
    for (const type of FILE_SUBJECT_TYPES) {
      const hanging = rows.filter((row) => row.subjectType === type && row.subjectId !== null)
      if (hanging.length === 0) continue
      const { table, name } = RECORDS[type]
      const ids = [...new Set(hanging.map((row) => row.subjectId))]
      const found = await db
        .select({ id: table.id, name })
        .from(table)
        .where(
          and(
            eq(table.workspaceId, workspaceId),
            inArray(table.id, ids),
            openRecords(type, viewer),
          ),
        )
      const names = new Map(found.map((record) => [String(record.id), record.name]))
      for (const { id, subjectId } of hanging) {
        const known = subjectId === null ? undefined : names.get(subjectId)
        if (subjectId !== null && known !== undefined) {
          attachedTo.set(id, { type, id: subjectId, name: known })
        }
      }
    }

    const unnamed = rows.filter((row) => !attachedTo.has(row.id)).map((row) => row.id)
    if (unnamed.length > 0) {
      const found = await db
        .select({
          fileId: emailAttachments.fileId,
          threadId: emailMessages.threadId,
          subject: emailMessages.subject,
        })
        .from(emailAttachments)
        .innerJoin(
          emailMessages,
          and(
            eq(emailMessages.id, emailAttachments.emailMessageId),
            eq(emailMessages.workspaceId, workspaceId),
            isNull(emailMessages.deletedAt),
          ),
        )
        .innerJoin(
          emailThreads,
          and(
            eq(emailThreads.id, emailMessages.threadId),
            eq(emailThreads.workspaceId, workspaceId),
            isNull(emailThreads.deletedAt),
          ),
        )
        .where(
          and(
            eq(emailAttachments.workspaceId, workspaceId),
            inArray(emailAttachments.fileId, unnamed),
          ),
        )
      for (const { fileId, threadId, subject } of found) {
        if (fileId) attachedTo.set(fileId, { type: "email", id: threadId, name: subject ?? "" })
      }
    }
    return rows.map((row) => ({ ...row, attachedTo: attachedTo.get(row.id) ?? null }))
  }

  /** What the workspace's files take up: reserved, in use and in the trash. */
  async function usedBytes(db: Database, workspaceId: string): Promise<number> {
    const rows = await db
      .select({ total: sql<string>`coalesce(sum(${files.sizeBytes}), 0)` })
      .from(files)
      .where(eq(files.workspaceId, workspaceId))
    return Number(rows[0]?.total ?? 0)
  }

  return {
    usedBytes,

    /** One page of files the viewer may open, newest first, with the names of their records. */
    async search(db: Database, opts: SearchFilesOptions) {
      const limit = Math.min(Math.max(opts.limit ?? 25, 1), 200)
      if (opts.subjectType !== undefined && !isFileSubjectType(opts.subjectType)) {
        throw new Error("files.search: unknown subjectType filter")
      }
      if (opts.subjectId !== undefined && !isUuid(opts.subjectId)) {
        return { data: [] as FileWithRecord[], pagination: { nextCursor: null, limit } }
      }
      const inWorkspace = eq(files.workspaceId, opts.workspaceId)
      const page = keyset({
        by: [opts.deleted ? files.deletedAt : files.createdAt],
        id: files.id,
        order: opts.order ?? "desc",
        cursor: opts.cursor,
        within: inWorkspace,
      })
      const name = opts.query ? literal(opts.query.trim()) : undefined
      const rows = await db
        .select()
        .from(files)
        .where(
          and(
            inWorkspace,
            opts.deleted ? isNotNull(files.deletedAt) : isNull(files.deletedAt),
            eq(files.status, "ready"),
            name ? ilike(files.fileName, `%${name}%`) : undefined,
            opts.mimeType ? ofType(opts.mimeType) : undefined,
            opts.subjectType ? eq(files.subjectType, opts.subjectType) : undefined,
            opts.subjectId ? eq(files.subjectId, opts.subjectId) : undefined,
            accessible(db, opts),
            or(isNotNull(files.subjectType), notExists(shownInsideEmail(db, opts.workspaceId))),
            page.after,
          ),
        )
        .orderBy(...page.orderBy)
        .limit(limit + 1)
      const data = rows.slice(0, limit)
      const nextCursor = rows.length > limit ? (data.at(-1)?.id ?? null) : null
      return {
        data: await withRecords(db, opts, data),
        pagination: { nextCursor, limit },
      }
    },

    /** A file the viewer may open. `deleted` looks in the trash instead. */
    async findVisible(
      db: Database,
      workspaceId: string,
      id: string,
      options: { visibleTo?: string | null; deleted?: boolean } = {},
    ): Promise<FileWithRecord | null> {
      if (!isUuid(id)) return null
      const viewer = { workspaceId, visibleTo: options.visibleTo }
      const rows = await db
        .select()
        .from(files)
        .where(
          and(
            eq(files.id, id),
            eq(files.workspaceId, workspaceId),
            options.deleted ? isNotNull(files.deletedAt) : isNull(files.deletedAt),
            eq(files.status, "ready"),
            accessible(db, viewer),
          ),
        )
        .limit(1)
      return (await withRecords(db, viewer, rows))[0] ?? null
    },

    /** Whether a file may be hung on this record: it exists and the viewer may open it. */
    async isSubjectVisible(
      db: Database,
      workspaceId: string,
      subjectType: string,
      subjectId: string,
      visibleTo?: string | null,
    ): Promise<boolean> {
      if (!isUuid(subjectId) || !isFileSubjectType(subjectType)) return false
      const { table } = RECORDS[subjectType]
      const rows = await db
        .select({ id: table.id })
        .from(table)
        .where(
          and(
            eq(table.workspaceId, workspaceId),
            eq(table.id, subjectId),
            openRecords(subjectType, { workspaceId, visibleTo }),
          ),
        )
        .limit(1)
      return rows.length > 0
    },

    /**
     * Take note of an upload that is about to start, if the workspace has room
     * for it. Null = no room.
     */
    async reserveUpload(
      db: Database,
      workspaceId: string,
      input: CreateFileInput,
      actorId: string | undefined,
      options: {
        /** All files of the workspace together. Null = no limit. */
        limitBytes: number | null
        /** Not confirmed by then: the clean-up removes it. */
        discardAfter: Date
      },
    ): Promise<FileRow | null> {
      const { limitBytes, discardAfter } = options
      return db.transaction(async (tx) => {
        if (limitBytes !== null) {
          // One at a time per workspace: two uploads that start together would
          // otherwise both find room for themselves alone.
          await tx.execute(
            sql`SELECT pg_advisory_xact_lock(hashtextextended(${`files:${workspaceId}`}, 0))`,
          )
          const used = await usedBytes(tx as unknown as Database, workspaceId)
          if (used + input.sizeBytes > limitBytes) return null
        }
        const rows = await tx
          .insert(files)
          .values({
            ...toFileValues(input),
            ...newFile(workspaceId, input, actorId),
            status: "pending",
            discardAfter,
          })
          .returning()
        return rows[0] ?? null
      })
    },

    /** An upload by the person who started it, whether it is confirmed by now or not. */
    async findUpload(
      db: Database,
      workspaceId: string,
      id: string,
      actorId: string,
    ): Promise<FileRow | null> {
      if (!isUuid(id)) return null
      const rows = await db
        .select()
        .from(files)
        .where(
          and(
            eq(files.id, id),
            eq(files.workspaceId, workspaceId),
            eq(files.createdBy, actorId),
            ne(files.status, "canceled"),
            isNull(files.deletedAt),
          ),
        )
        .limit(1)
      return rows[0] ?? null
    },

    /** Somebody is still at it: the clean-up leaves the upload alone for longer. */
    async extendUpload(
      db: Database,
      workspaceId: string,
      id: string,
      discardAfter: Date,
    ): Promise<boolean> {
      const rows = await db
        .update(files)
        .set({ discardAfter, updatedAt: new Date() })
        .where(
          and(eq(files.id, id), eq(files.workspaceId, workspaceId), eq(files.status, "pending")),
        )
        .returning({ id: files.id })
      return rows.length > 0
    },

    /**
     * The upload becomes a file, or a draft that waits for its email until
     * `draftUntil`. Null when that has already happened: only one caller wins.
     */
    async confirmUpload(
      db: Database,
      workspaceId: string,
      id: string,
      draftUntil: Date | null = null,
    ): Promise<FileWithRecord | null> {
      const rows = await db
        .update(files)
        .set({
          status: draftUntil ? "draft" : "ready",
          discardAfter: draftUntil,
          updatedAt: new Date(),
        })
        .where(
          and(eq(files.id, id), eq(files.workspaceId, workspaceId), eq(files.status, "pending")),
        )
        .returning()
      return (await withRecords(db, { workspaceId }, rows))[0] ?? null
    },

    /**
     * Nobody wants this any more: a canceled upload, a file taken out of an
     * email before it was sent, or one that leaves the trash for good. False
     * for a file in use. It takes up no space from now on. The row goes later,
     * because the upload link may still work: after `discardAfter` the clean-up
     * looks again whether something arrived in spite of it.
     */
    async giveUp(
      db: Database,
      workspaceId: string,
      id: string,
      discardAfter: Date,
    ): Promise<boolean> {
      const rows = await db
        .update(files)
        .set({ status: "canceled", sizeBytes: 0, discardAfter, updatedAt: new Date() })
        .where(
          and(
            eq(files.id, id),
            eq(files.workspaceId, workspaceId),
            or(inArray(files.status, ["pending", "draft"]), isNotNull(files.deletedAt)),
          ),
        )
        .returning({ id: files.id })
      return rows.length > 0
    },

    async update(
      db: Database,
      workspaceId: string,
      id: string,
      input: UpdateFileInput,
      actorId?: string,
    ): Promise<FileWithRecord | null> {
      const rows = await db
        .update(files)
        .set({
          ...toFileValues(input),
          updatedAt: new Date(),
          ...(actorId === undefined ? {} : { updatedBy: actorId }),
        })
        .where(
          and(
            eq(files.id, id),
            eq(files.workspaceId, workspaceId),
            eq(files.status, "ready"),
            isNull(files.deletedAt),
          ),
        )
        .returning()
      return (await withRecords(db, { workspaceId }, rows))[0] ?? null
    },

    /** Into the trash (true), or out of it again (false). */
    async setDeleted(
      db: Database,
      workspaceId: string,
      id: string,
      deleted: boolean,
      actorId?: string,
    ): Promise<boolean> {
      const rows = await db
        .update(files)
        .set({
          deletedAt: deleted ? new Date() : null,
          updatedAt: new Date(),
          ...(actorId === undefined ? {} : { updatedBy: actorId }),
        })
        .where(
          and(
            eq(files.id, id),
            eq(files.workspaceId, workspaceId),
            eq(files.status, "ready"),
            deleted ? isNull(files.deletedAt) : isNotNull(files.deletedAt),
          ),
        )
        .returning({ id: files.id })
      return rows.length > 0
    },

    /** Remove the row. Remove the stored object first, or nothing knows of it any more. */
    async purge(db: Database, workspaceId: string, id: string): Promise<boolean> {
      const rows = await db
        .delete(files)
        .where(
          and(
            eq(files.id, id),
            eq(files.workspaceId, workspaceId),
            // Never a file somebody can still see.
            or(isNotNull(files.deletedAt), ne(files.status, "ready")),
          ),
        )
        .returning({ id: files.id })
      return rows.length > 0
    },

    /**
     * For the clean-up job, of ALL workspaces, oldest first: uploads that were
     * not finished and drafts that were not sent in time, or files that went
     * into the trash before `before`. Call `giveUp` for each one that is not
     * canceled yet: its email may be on the way at this very moment.
     */
    async listRemovable(
      db: Database,
      kind: "unfinished-uploads" | "deleted-files",
      before: Date,
      limit = 100,
    ): Promise<Array<Pick<FileRow, "id" | "workspaceId" | "storageKey" | "status">>> {
      const [condition, since] =
        kind === "unfinished-uploads"
          ? [ne(files.status, "ready"), files.discardAfter]
          : [isNotNull(files.deletedAt), files.deletedAt]
      return db
        .select({
          id: files.id,
          workspaceId: files.workspaceId,
          storageKey: files.storageKey,
          status: files.status,
        })
        .from(files)
        .where(and(condition, lt(since, before)))
        .orderBy(since, files.id)
        .limit(limit)
    },
  }
}

/** Typed by people: a `%` is a percent sign, not "anything". */
function literal(text: string): string {
  return text.replace(/[\\%_]/g, (char) => `\\${char}`)
}

function ofType(mimeType: string): SQL | undefined {
  return mimeType.endsWith("/*")
    ? like(files.mimeType, `${literal(mimeType.slice(0, -1))}%`)
    : eq(files.mimeType, mimeType)
}

function newFile(workspaceId: string, input: CreateFileInput, actorId?: string) {
  return {
    workspaceId,
    fileName: normalizeFileName(input.fileName),
    mimeType: input.mimeType ?? null,
    sizeBytes: input.sizeBytes,
    storageKey: input.storageKey,
    ...(actorId === undefined ? {} : { createdBy: actorId, updatedBy: actorId }),
  }
}

export type FilesRepository = ReturnType<typeof createFilesRepository>
