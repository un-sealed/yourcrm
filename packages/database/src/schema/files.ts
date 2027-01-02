import { isNotNull, isNull, ne, sql } from "drizzle-orm"
import { bigint, check, index, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core"
import { baseColumns, ownerColumn, workspaceColumn } from "./base"

/**
 * Files module tables (spec 29-files, P0).
 *
 * - `files`: one row per stored object. Bytes live in S3-compatible storage
 *   (`@unsealed-crm/storage`). `storage_key` says where, is made up by the server
 *   and never leaves it.
 * - `status`: a row exists from the moment somebody asks for an upload link
 *   (`pending`), which also reserves its space. It is a file for other people
 *   only once the server has seen the object (`ready`). A given-up row
 *   (`canceled`) is kept until its link has run out (`discard_after`), so that
 *   nothing can be stored that no row knows of.
 * - `subject_type` + `subject_id`: the record the file hangs on. Plain columns
 *   without a foreign key, because they point at one of several tables (same
 *   rule as taggables.record_id). Who may open that record may open the file.
 */

export const FILE_SUBJECT_TYPES = ["person", "company", "deal", "ticket"] as const

export type FileSubjectType = (typeof FILE_SUBJECT_TYPES)[number]

export function isFileSubjectType(value: unknown): value is FileSubjectType {
  return typeof value === "string" && (FILE_SUBJECT_TYPES as readonly string[]).includes(value)
}

export const FILE_STATUSES = ["pending", "draft", "ready", "canceled"] as const

export type FileStatus = (typeof FILE_STATUSES)[number]

export const files = pgTable(
  "files",
  {
    ...baseColumns,
    ...workspaceColumn,
    ...ownerColumn,
    fileName: varchar("file_name", { length: 255 }).notNull(),
    mimeType: varchar("mime_type", { length: 128 }),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull().default(0),
    storageKey: text("storage_key").notNull(),
    status: varchar("status", { length: 16, enum: FILE_STATUSES }).notNull().default("ready"),
    discardAfter: timestamp("discard_after", { withTimezone: true }),
    subjectType: varchar("subject_type", { length: 64 }),
    subjectId: uuid("subject_id"),
    description: text("description"),
  },
  (t) => [
    index("files_workspace_idx").on(t.workspaceId),
    index("files_created_idx").on(t.workspaceId, t.createdAt, t.id).where(isNull(t.deletedAt)),
    index("files_subject_idx").on(t.subjectType, t.subjectId),
    index("files_mime_idx").on(t.workspaceId, t.mimeType),
    index("files_name_idx").on(t.workspaceId, sql`lower(${t.fileName})`),
    index("files_discard_idx")
      .on(t.discardAfter)
      .where(ne(t.status, sql`'ready'`)),
    index("files_deleted_idx").on(t.deletedAt).where(isNotNull(t.deletedAt)),
    index("files_usage_idx").on(t.workspaceId, t.sizeBytes),
    check("files_status_chk", sql`${t.status} IN ('pending', 'draft', 'ready', 'canceled')`),
  ],
)

export type File = typeof files.$inferSelect
export type NewFile = typeof files.$inferInsert
