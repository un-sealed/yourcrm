import { zValidator } from "@hono/zod-validator"
import { roleInWorkspace, type Session } from "@unsealed-crm/auth"
import {
  createPeopleService,
  createPersonSchema,
  personQuerySchema,
  personSchema,
  updatePersonSchema,
  type PeopleService,
} from "@unsealed-crm/crm/src/people"
import { getDb, writeAudit } from "@unsealed-crm/database"
import { createPeopleRepository } from "@unsealed-crm/database/src/repositories/people-repository"
import type {
  CreatePersonInput,
  UpdatePersonInput,
} from "@unsealed-crm/database/src/repositories/people-repository"
import { getEventBus } from "@unsealed-crm/events"
import { PermissionDeniedError } from "@unsealed-crm/permissions"
import { errorEnvelope, paginatedEnvelopeSchema, validationDetails } from "@unsealed-crm/validation"
import { Hono } from "hono"
import type { Context } from "hono"
import { z } from "zod"
import type { AppEnv } from "../../hono-env"
import { requireSession } from "../../middleware/auth"
import { zodToJsonSchema } from "../../openapi/zod-to-json-schema"

/**
 * People module (spec 06-people, P0) — the golden reference for module agents.
 *
 * Thin HTTP layer only: zod validation at the boundary, session from the
 * auth middleware, then straight into the domain service. No business logic
 * lives here. Denials surface as 403, unknown ids as 404, all in the shared
 * error envelope with the request id echoed.
 */

export const basePath = "/people"

const personEnvelope = z.object({ data: personSchema.passthrough() })
const personListEnvelope = paginatedEnvelopeSchema(personSchema.passthrough())

export type PeopleRouteDeps = {
  service?: PeopleService
}

function defaultService(): PeopleService {
  const db = getDb()
  const repository = createPeopleRepository()
  return createPeopleService({
    store: {
      list: (workspaceId, query) =>
        repository.search(db, {
          visibleTo: query.visibleTo,
          workspaceId,
          limit: query.limit,
          cursor: query.cursor,
          order: query.order,
          query: query.query,
          status: query.status,
        }),
      findById: (workspaceId, id) => repository.findById(db, workspaceId, id),
      findWithContacts: (workspaceId, id) => repository.findWithContacts(db, workspaceId, id),
      create: (workspaceId, input, actorId) =>
        repository.create(db, workspaceId, input as unknown as CreatePersonInput, actorId),
      update: (workspaceId, id, input, actorId) =>
        repository.update(db, workspaceId, id, input as unknown as UpdatePersonInput, actorId),
      softDelete: async (workspaceId, id, actorId) => {
        await repository.softDelete(db, workspaceId, id, actorId)
      },
      restore: async (workspaceId, id, visibleTo) => {
        await repository.restore(db, workspaceId, id, visibleTo)
      },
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

function mapError(c: Context<AppEnv>, err: unknown) {
  const requestId = c.get("requestId") as string | undefined
  if (err instanceof PermissionDeniedError) {
    return c.json(errorEnvelope("FORBIDDEN", err.message, requestId), 403)
  }
  if (err instanceof Error && (err as { code?: string }).code === "NOT_FOUND") {
    return c.json(errorEnvelope("NOT_FOUND", err.message, requestId), 404)
  }
  throw err
}

export function createRoutes(deps: PeopleRouteDeps = {}) {
  const app = new Hono<AppEnv>()
  // Lazy default wiring: route construction must never touch the database —
  // registry and full-app tests mount every module without a live Postgres.
  // The connection resolves on the first request that needs it (and then the
  // request fails loudly instead of crashing route setup).
  let cached: PeopleService | null = deps.service ?? null
  const service = () => (cached ??= defaultService())

  app.get(
    "/",
    requireSession(),
    zValidator("query", personQuerySchema, (result, c) => {
      if (!result.success) {
        return c.json(
          errorEnvelope(
            "VALIDATION_ERROR",
            "Invalid query parameters",
            c.req.header("x-request-id") ?? undefined,
            validationDetails(result.error),
          ),
          400,
        )
      }
    }),
    async (c) => {
      try {
        const result = await service().list(serviceContextOf(c), c.req.valid("query"))
        return c.json(result)
      } catch (err) {
        return mapError(c, err)
      }
    },
  )

  app.get("/:id", requireSession(), async (c) => {
    try {
      const found = await service().get(serviceContextOf(c), c.req.param("id"))
      return c.json({ data: { ...found.person, emails: found.emails, phones: found.phones } })
    } catch (err) {
      return mapError(c, err)
    }
  })

  app.post(
    "/",
    requireSession(),
    zValidator("json", createPersonSchema, (result, c) => {
      if (!result.success) {
        return c.json(
          errorEnvelope(
            "VALIDATION_ERROR",
            "Invalid request body",
            c.req.header("x-request-id") ?? undefined,
            validationDetails(result.error),
          ),
          400,
        )
      }
    }),
    async (c) => {
      try {
        const person = await service().create(serviceContextOf(c), c.req.valid("json"))
        return c.json({ data: person }, 201)
      } catch (err) {
        return mapError(c, err)
      }
    },
  )

  app.patch(
    "/:id",
    requireSession(),
    zValidator("json", updatePersonSchema, (result, c) => {
      if (!result.success) {
        return c.json(
          errorEnvelope(
            "VALIDATION_ERROR",
            "Invalid request body",
            c.req.header("x-request-id") ?? undefined,
            validationDetails(result.error),
          ),
          400,
        )
      }
    }),
    async (c) => {
      try {
        const person = await service().update(
          serviceContextOf(c),
          c.req.param("id"),
          c.req.valid("json"),
        )
        return c.json({ data: person })
      } catch (err) {
        return mapError(c, err)
      }
    },
  )

  app.delete("/:id", requireSession(), async (c) => {
    try {
      await service().softDelete(serviceContextOf(c), c.req.param("id"))
      return c.json({ data: { deleted: true } })
    } catch (err) {
      return mapError(c, err)
    }
  })

  app.post("/:id/restore", requireSession(), async (c) => {
    try {
      const person = await service().restore(serviceContextOf(c), c.req.param("id"))
      return c.json({ data: person })
    } catch (err) {
      return mapError(c, err)
    }
  })

  return app
}

export const openApiPaths = {
  "/api/v1/people": {
    get: {
      summary: "List people (cursor pagination, search, status filter)",
      operationId: "listPeople",
    },
    post: {
      summary: "Create a person",
      operationId: "createPerson",
      requestBody: {
        content: { "application/json": { schema: zodToJsonSchema(createPersonSchema) } },
      },
    },
  },
  "/api/v1/people/{id}": {
    get: { summary: "Get a person with contact methods", operationId: "getPerson" },
    patch: {
      summary: "Update a person",
      operationId: "updatePerson",
      requestBody: {
        content: { "application/json": { schema: zodToJsonSchema(updatePersonSchema) } },
      },
    },
    delete: { summary: "Soft-delete a person", operationId: "deletePerson" },
  },
  "/api/v1/people/{id}/restore": {
    post: { summary: "Restore a soft-deleted person", operationId: "restorePerson" },
  },
}

export { personEnvelope, personListEnvelope }
