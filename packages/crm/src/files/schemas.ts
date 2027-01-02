import { paginationQuerySchema } from "@unsealed-crm/validation"
import { z } from "zod"

/** The records a file can hang on (FILE_SUBJECT_TYPES of the database schema). */
export const FILE_SUBJECT_TYPES = ["person", "company", "deal", "ticket"] as const

export type FileSubjectType = (typeof FILE_SUBJECT_TYPES)[number]

const recordId = z.uuid()

const subjectFields = {
  subjectType: z.enum(FILE_SUBJECT_TYPES).nullish(),
  subjectId: recordId.nullish(),
}

/** One without the other would be a file that hangs on nothing anybody can open. */
function namesOneRecord(value: { subjectType?: unknown; subjectId?: unknown }): boolean {
  return (value.subjectType ?? null) === null
    ? (value.subjectId ?? null) === null
    : (value.subjectId ?? null) !== null
}

const INCOMPLETE_SUBJECT = { message: "subjectType and subjectId must be provided together" }

/**
 * What a client says about a file before it uploads it. Where the file will be
 * stored is not among it: the server decides that and never tells. Size and
 * type are checked again when the file has arrived.
 */
export const startUploadSchema = z
  .object({
    fileName: z.string().min(1).max(1_000),
    /** What the browser thinks it is. Empty or odd = we go by the name. */
    mimeType: z.string().max(255).nullish(),
    sizeBytes: z.number().int().min(1, "This file is empty."),
    description: z.string().max(10_000).nullish(),
    ...subjectFields,
  })
  .refine(namesOneRecord, INCOMPLETE_SUBJECT)

export type StartUploadInput = z.infer<typeof startUploadSchema>

export const confirmUploadSchema = z.object({
  /**
   * The file was chosen for an email that is still being written. It stays out
   * of sight until that email is sent, and goes away when it never is.
   */
  forEmail: z.boolean().default(false),
})

/** Name, description, owner, and the record it hangs on. Never what was stored. */
export const updateFileSchema = z
  .object({
    fileName: z.string().trim().min(1).max(1_000).optional(),
    ownerId: recordId.nullish(),
    description: z.string().max(10_000).nullish(),
    ...subjectFields,
  })
  .refine((value) => Object.keys(value).length > 0, { message: "patch must not be empty" })
  .refine(
    (value) => (value.subjectType === undefined) === (value.subjectId === undefined),
    INCOMPLETE_SUBJECT,
  )
  .refine(namesOneRecord, INCOMPLETE_SUBJECT)

export type UpdateFileInput = z.infer<typeof updateFileSchema>

export const fileQuerySchema = paginationQuerySchema.extend({
  query: z.string().trim().max(255).optional(),
  /** One type, or all of one kind: `image/*`. */
  mimeType: z.string().trim().max(128).optional(),
  subjectType: z.enum(FILE_SUBJECT_TYPES).optional(),
  subjectId: recordId.optional(),
  /** `true`: the trash instead of the files. */
  deleted: z
    .enum(["true", "false"])
    .optional()
    .transform((value) => value === "true"),
})

export type FileQuery = z.infer<typeof fileQuerySchema>

/** A file as other people and programs get to see it. */
export const fileSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  fileName: z.string(),
  mimeType: z.string().nullable(),
  sizeBytes: z.number(),
  /** What the browser can show without saving it: see the preview link. */
  preview: z.enum(["image", "pdf"]).nullable(),
  subjectType: z.string().nullable(),
  subjectId: z.string().nullable(),
  /** The record by name, or the email the file came with. */
  attachedTo: z.object({ type: z.string(), id: z.string(), name: z.string() }).nullable(),
  ownerId: z.string().nullable(),
  description: z.string().nullable(),
  createdBy: z.string().nullable(),
  createdAt: z.date(),
  updatedAt: z.date(),
  deletedAt: z.date().nullable(),
})

export type FileDto = z.infer<typeof fileSchema>

export const uploadLinkSchema = z.object({
  url: z.string(),
  method: z.literal("PUT"),
  /** Send exactly these, the signature covers them. */
  headers: z.record(z.string(), z.string()),
  expiresAt: z.date(),
})

export const startedUploadSchema = z.object({
  /** The id the file will have. Nobody can open it before it is confirmed. */
  id: z.string(),
  fileName: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number(),
  upload: uploadLinkSchema,
})

export type StartedUpload = z.infer<typeof startedUploadSchema>

export const fileLinkSchema = z.object({ url: z.string(), expiresAt: z.date() })

export type FileLink = z.infer<typeof fileLinkSchema>

export const fileLimitsSchema = z.object({
  maxFileBytes: z.number(),
  usedBytes: z.number(),
  /** Null = no limit. */
  workspaceBytes: z.number().nullable(),
})

export type FileLimits = z.infer<typeof fileLimitsSchema>
