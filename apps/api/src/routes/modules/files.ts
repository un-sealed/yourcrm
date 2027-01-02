import { zValidator } from "@hono/zod-validator"
import { roleInWorkspace, type RateLimiter, type Session } from "@unsealed-crm/auth"
import {
  confirmUploadSchema,
  createFilesService,
  fileLimitsSchema,
  fileLinkSchema,
  fileQuerySchema,
  fileSchema,
  startedUploadSchema,
  startUploadSchema,
  updateFileSchema,
  type FilesService,
} from "@unsealed-crm/crm/src/files"
import { getDb, writeAudit } from "@unsealed-crm/database"
import { createFilesRepository } from "@unsealed-crm/database/src/repositories/files-repository"
import { getEventBus } from "@unsealed-crm/events"
import { PermissionDeniedError } from "@unsealed-crm/permissions"
import { errorEnvelope, paginatedEnvelopeSchema, validationDetails } from "@unsealed-crm/validation"
import { Hono } from "hono"
import type { Context } from "hono"
import { z } from "zod"
import { getEnv } from "../../env"
import type { AppEnv } from "../../hono-env"
import { createRateLimiter, tooManyRequests } from "../../lib/rate-limit"
import { getStorage, storageUnavailable } from "../../lib/storage"
import { requireSession } from "../../middleware/auth"
import { zodToJsonSchema } from "../../openapi/zod-to-json-schema"

/**
 * Files module (spec 29-files, P0).
 *
 * Thin HTTP layer only: zod validation at the boundary, session from the auth
 * middleware, then straight into the domain service.
 *
 * Bytes never flow through these handlers. `POST /uploads` checks what is
 * about to come and answers with a link, the browser sends the file to the
 * storage, and `POST /uploads/:id/confirm` looks at what arrived. Only then
 * does the file exist for others, and one that was chosen for an email
 * (`forEmail`) only when that email is sent.
 */

export const basePath = "/files"

const fileEnvelope = z.object({ data: fileSchema })
const fileListEnvelope = paginatedEnvelopeSchema(fileSchema)
const uploadEnvelope = z.object({ data: startedUploadSchema })
const linkEnvelope = z.object({ data: fileLinkSchema })
const limitsEnvelope = z.object({ data: fileLimitsSchema })

export type FilesRouteDeps = {
  service?: FilesService
  limiter?: RateLimiter
}

const MB = 1024 * 1024

/** The one wiring of stored files. Other modules that send or keep files use it too. */
export function createDefaultFilesService(): FilesService {
  const db = getDb()
  const repository = createFilesRepository()
  const env = getEnv()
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

function serviceContextOf(c: Context<AppEnv>) {
  const session = c.get("session") as Session | null
  return {
    workspaceId: session?.workspaceId ?? "",
    actorId: session?.user.id ?? "",
    role: session ? roleInWorkspace(session) : "viewer",
    recordVisibility: session?.recordVisibility,
    correlationId: c.get("requestId") as string | undefined,
  }
}

const STATUS_BY_CODE = {
  NOT_FOUND: 404,
  UPLOAD_INCOMPLETE: 409,
  UPLOAD_FINISHED: 409,
  STORAGE_FULL: 409,
  FILE_CONTENT_MISSING: 410,
  FILE_TOO_LARGE: 413,
  FILE_TYPE_NOT_ALLOWED: 415,
  PREVIEW_UNAVAILABLE: 415,
  UPLOAD_MISMATCH: 422,
} as const

function mapError(c: Context<AppEnv>, err: unknown) {
  const requestId = c.get("requestId") as string | undefined
  if (err instanceof PermissionDeniedError) {
    return c.json(errorEnvelope("FORBIDDEN", err.message, requestId), 403)
  }
  const unavailable = storageUnavailable(c, err)
  if (unavailable) return unavailable
  const code = err instanceof Error ? (err as { code?: unknown }).code : undefined
  if (err instanceof Error && typeof code === "string" && code in STATUS_BY_CODE) {
    const status = STATUS_BY_CODE[code as keyof typeof STATUS_BY_CODE]
    return c.json(errorEnvelope(code, err.message, requestId), status)
  }
  throw err
}

/** 400 with the reasons, in the shared envelope. */
function valid<Target extends "json" | "query", Schema extends z.ZodType>(
  target: Target,
  schema: Schema,
) {
  return zValidator(target, schema, (result, c) => {
    if (result.success) return
    return c.json(
      errorEnvelope(
        "VALIDATION_ERROR",
        target === "json" ? "Invalid request body" : "Invalid query parameters",
        c.req.header("x-request-id") ?? undefined,
        validationDetails(result.error),
      ),
      400,
    )
  })
}

export function createRoutes(deps: FilesRouteDeps = {}) {
  const app = new Hono<AppEnv>()
  // Lazy default wiring: route construction must never touch the database —
  // registry and full-app tests mount every module without a live Postgres.
  let cached: FilesService | null = deps.service ?? null
  const service = () => (cached ??= createDefaultFilesService())
  const limiter = deps.limiter ?? createRateLimiter("fileUpload")

  /** Every link lets one more file into the storage, before we have seen it. */
  async function overLimit(c: Context<AppEnv>) {
    const { workspaceId, actorId } = serviceContextOf(c)
    const decision = await limiter.consume(`${workspaceId}:${actorId}`)
    return decision.allowed ? null : tooManyRequests(c, decision.retryAfterMs)
  }

  const answer = async (
    c: Context<AppEnv>,
    run: () => Promise<unknown>,
    status: 200 | 201 = 200,
  ) => {
    try {
      return c.json({ data: await run() }, status)
    } catch (err) {
      return mapError(c, err)
    }
  }

  app.get("/", requireSession(), valid("query", fileQuerySchema), async (c) => {
    try {
      // The schema turns "true" into a boolean, and the service parses again.
      return c.json(await service().list(serviceContextOf(c), c.req.query()))
    } catch (err) {
      return mapError(c, err)
    }
  })

  app.get("/limits", requireSession(), (c) =>
    answer(c, () => service().limits(serviceContextOf(c))),
  )

  app.post("/uploads", requireSession(), valid("json", startUploadSchema), async (c) => {
    const limited = await overLimit(c)
    if (limited) return limited
    return answer(c, () => service().startUpload(serviceContextOf(c), c.req.valid("json")), 201)
  })

  app.post("/uploads/:id/renew", requireSession(), async (c) => {
    const limited = await overLimit(c)
    if (limited) return limited
    return answer(c, () => service().renewUpload(serviceContextOf(c), c.req.param("id")))
  })

  // The body may be left out: then the file is for everybody who may see it.
  app.post("/uploads/:id/confirm", requireSession(), valid("json", confirmUploadSchema), (c) =>
    answer(c, () =>
      service().confirmUpload(serviceContextOf(c), c.req.param("id"), c.req.valid("json")),
    ),
  )

  app.delete("/uploads/:id", requireSession(), (c) =>
    answer(c, async () => {
      await service().cancelUpload(serviceContextOf(c), c.req.param("id"))
      return { canceled: true }
    }),
  )

  app.get("/:id/download-url", requireSession(), (c) =>
    answer(c, () => service().getDownloadUrl(serviceContextOf(c), c.req.param("id"))),
  )

  app.get("/:id/preview-url", requireSession(), (c) =>
    answer(c, () => service().getPreviewUrl(serviceContextOf(c), c.req.param("id"))),
  )

  app.get("/:id", requireSession(), (c) =>
    answer(c, () => service().get(serviceContextOf(c), c.req.param("id"))),
  )

  app.patch("/:id", requireSession(), valid("json", updateFileSchema), (c) =>
    answer(c, () => service().update(serviceContextOf(c), c.req.param("id"), c.req.valid("json"))),
  )

  app.delete("/:id", requireSession(), (c) =>
    answer(c, async () => {
      await service().softDelete(serviceContextOf(c), c.req.param("id"))
      return { deleted: true }
    }),
  )

  app.post("/:id/restore", requireSession(), (c) =>
    answer(c, () => service().restore(serviceContextOf(c), c.req.param("id"))),
  )

  app.delete("/:id/permanent", requireSession(), (c) =>
    answer(c, async () => {
      await service().removeForGood(serviceContextOf(c), c.req.param("id"))
      return { deleted: true }
    }),
  )

  return app
}

const jsonBody = (schema: z.ZodType) => ({
  content: { "application/json": { schema: zodToJsonSchema(schema) } },
})

export const openApiPaths = {
  "/api/v1/files": {
    get: {
      summary:
        "List files, newest first (search by name, filter by type or by the record they hang on; deleted=true lists the trash, admins only)",
      operationId: "listFiles",
    },
  },
  "/api/v1/files/limits": {
    get: {
      summary: "Largest file, space used by the workspace and its limit, in bytes",
      operationId: "getFileLimits",
    },
  },
  "/api/v1/files/uploads": {
    post: {
      summary:
        "Start an upload: checks name, size and room, and answers with a link. PUT the file to it with exactly the given headers, then confirm",
      operationId: "startFileUpload",
      requestBody: jsonBody(startUploadSchema),
    },
  },
  "/api/v1/files/uploads/{id}": {
    delete: { summary: "Cancel an upload you started", operationId: "cancelFileUpload" },
  },
  "/api/v1/files/uploads/{id}/renew": {
    post: {
      summary: "A new link for the same upload, when the first one ran out",
      operationId: "renewFileUpload",
    },
  },
  "/api/v1/files/uploads/{id}/confirm": {
    post: {
      summary: "Finish an upload: the stored file is compared with what was announced",
      operationId: "confirmFileUpload",
      requestBody: jsonBody(confirmUploadSchema),
    },
  },
  "/api/v1/files/{id}": {
    get: { summary: "Get a file's details", operationId: "getFile" },
    patch: {
      summary: "Rename or describe a file, or hang it on another record",
      operationId: "updateFile",
      requestBody: jsonBody(updateFileSchema),
    },
    delete: { summary: "Move a file to the trash", operationId: "deleteFile" },
  },
  "/api/v1/files/{id}/download-url": {
    get: {
      summary: "A link that saves the file, valid for five minutes",
      operationId: "getFileDownloadUrl",
    },
  },
  "/api/v1/files/{id}/preview-url": {
    get: {
      summary: "A link that shows an image or a PDF in the browser, valid for five minutes",
      operationId: "getFilePreviewUrl",
    },
  },
  "/api/v1/files/{id}/restore": {
    post: { summary: "Take a file out of the trash", operationId: "restoreFile" },
  },
  "/api/v1/files/{id}/permanent": {
    delete: {
      summary: "Remove a file in the trash for good (admins only)",
      operationId: "removeFileForGood",
    },
  },
}

export { fileEnvelope, fileListEnvelope, limitsEnvelope, linkEnvelope, uploadEnvelope }
