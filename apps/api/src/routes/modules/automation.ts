import { zValidator } from "@hono/zod-validator"
import { roleInWorkspace, type Session } from "@unsealed-crm/auth"
import {
  createWorkflowSchema,
  describeWorkflowCatalogue,
  runWorkflowSchema,
  updateWorkflowSchema,
  workflowQuerySchema,
  workflowRunQuerySchema,
  workflowRunSchema,
  workflowSchema,
  type WorkflowAutomationService,
} from "@unsealed-crm/crm/src/automation"
import { describeWorkflowTargets } from "@unsealed-crm/database/src/repositories/automation-repository"
import { PermissionDeniedError } from "@unsealed-crm/permissions"
import { getAutomationService } from "@unsealed-crm/runtime/src/services/automation"
import { errorEnvelope, paginatedEnvelopeSchema, validationDetails } from "@unsealed-crm/validation"
import { Hono } from "hono"
import type { Context } from "hono"
import { z } from "zod"
import type { AppEnv } from "../../hono-env"
import { requireSession } from "../../middleware/auth"
import { zodToJsonSchema } from "../../openapi/zod-to-json-schema"

/**
 * Workflow automation module (spec 25-automation, P0).
 *
 * Thin HTTP layer only: zod validation at the boundary, session from the
 * auth middleware, then straight into the domain service. The interesting
 * parts — idempotency, permission inheritance and loop protection — all
 * live in `@unsealed-crm/crm/src/automation`, and the service is put together in
 * `@unsealed-crm/runtime`, because the worker uses the same one: it starts runs
 * when events arrive and executes them.
 */

export const basePath = "/automation"

const workflowEnvelope = z.object({ data: workflowSchema.passthrough() })
const workflowListEnvelope = paginatedEnvelopeSchema(workflowSchema.passthrough())
const workflowRunListEnvelope = paginatedEnvelopeSchema(workflowRunSchema.passthrough())

export type AutomationRouteDeps = {
  service?: WorkflowAutomationService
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
  // A definition that names an unknown object, field or action type never
  // reaches SQL — the repository rejects it. Surface it as a 400.
  if (err instanceof Error && (err as { code?: string }).code === "INVALID_WORKFLOW") {
    return c.json(errorEnvelope("VALIDATION_ERROR", err.message, requestId), 400)
  }
  throw err
}

function invalidBody(c: Context, result: { error: z.core.$ZodError }) {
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

function invalidQuery(c: Context, result: { error: z.core.$ZodError }) {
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

export function createRoutes(deps: AutomationRouteDeps = {}) {
  const app = new Hono<AppEnv>()
  // Lazy default wiring: route construction must never touch the database —
  // registry and full-app tests mount every module without a live Postgres.
  let cached: WorkflowAutomationService | null = deps.service ?? null
  const service = () => (cached ??= getAutomationService())

  // Static segments first: `/catalogue` and `/runs` must not be swallowed
  // by `/:id`.
  app.get("/catalogue", requireSession(), (c) =>
    c.json({ data: { ...describeWorkflowCatalogue(), targets: describeWorkflowTargets() } }),
  )

  app.get(
    "/runs",
    requireSession(),
    zValidator("query", workflowRunQuerySchema, (result, c) => {
      if (!result.success) return invalidQuery(c, result)
    }),
    async (c) => {
      try {
        return c.json(await service().listRuns(serviceContextOf(c), c.req.valid("query")))
      } catch (err) {
        return mapError(c, err)
      }
    },
  )

  app.get("/runs/:runId", requireSession(), async (c) => {
    try {
      const detail = await service().getRun(serviceContextOf(c), c.req.param("runId"))
      return c.json({ data: { ...detail.run, steps: detail.steps } })
    } catch (err) {
      return mapError(c, err)
    }
  })

  app.get(
    "/",
    requireSession(),
    zValidator("query", workflowQuerySchema, (result, c) => {
      if (!result.success) return invalidQuery(c, result)
    }),
    async (c) => {
      try {
        return c.json(await service().list(serviceContextOf(c), c.req.valid("query")))
      } catch (err) {
        return mapError(c, err)
      }
    },
  )

  app.post(
    "/",
    requireSession(),
    zValidator("json", createWorkflowSchema, (result, c) => {
      if (!result.success) return invalidBody(c, result)
    }),
    async (c) => {
      try {
        const workflow = await service().create(serviceContextOf(c), c.req.valid("json"))
        return c.json({ data: workflow }, 201)
      } catch (err) {
        return mapError(c, err)
      }
    },
  )

  app.get("/:id", requireSession(), async (c) => {
    try {
      return c.json({ data: await service().get(serviceContextOf(c), c.req.param("id")) })
    } catch (err) {
      return mapError(c, err)
    }
  })

  app.patch(
    "/:id",
    requireSession(),
    zValidator("json", updateWorkflowSchema, (result, c) => {
      if (!result.success) return invalidBody(c, result)
    }),
    async (c) => {
      try {
        const workflow = await service().update(
          serviceContextOf(c),
          c.req.param("id"),
          c.req.valid("json"),
        )
        return c.json({ data: workflow })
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
      return c.json({ data: await service().restore(serviceContextOf(c), c.req.param("id")) })
    } catch (err) {
      return mapError(c, err)
    }
  })

  // Enabling an automation is the privileged act (`run_automation`);
  // disabling one only needs `update`. See the service for why.
  app.post("/:id/enable", requireSession(), async (c) => {
    try {
      const workflow = await service().setEnabled(serviceContextOf(c), c.req.param("id"), true)
      return c.json({ data: workflow })
    } catch (err) {
      return mapError(c, err)
    }
  })

  app.post("/:id/disable", requireSession(), async (c) => {
    try {
      const workflow = await service().setEnabled(serviceContextOf(c), c.req.param("id"), false)
      return c.json({ data: workflow })
    } catch (err) {
      return mapError(c, err)
    }
  })

  app.post(
    "/:id/run",
    requireSession(),
    zValidator("json", runWorkflowSchema, (result, c) => {
      if (!result.success) return invalidBody(c, result)
    }),
    async (c) => {
      try {
        const result = await service().runNow(
          serviceContextOf(c),
          c.req.param("id"),
          c.req.valid("json"),
        )
        return c.json({ data: result }, 202)
      } catch (err) {
        return mapError(c, err)
      }
    },
  )

  app.get("/:id/runs", requireSession(), async (c) => {
    try {
      const result = await service().listRuns(serviceContextOf(c), {
        workflowId: c.req.param("id"),
      })
      return c.json(result)
    } catch (err) {
      return mapError(c, err)
    }
  })

  return app
}

export const openApiPaths = {
  "/api/v1/automation": {
    get: {
      summary: "List workflows (search, status and trigger filters)",
      operationId: "listWorkflows",
    },
    post: {
      summary: "Create a workflow (always created disabled)",
      operationId: "createWorkflow",
      requestBody: {
        content: { "application/json": { schema: zodToJsonSchema(createWorkflowSchema) } },
      },
    },
  },
  "/api/v1/automation/catalogue": {
    get: {
      summary: "Triggerable events, action types and updatable target fields",
      operationId: "getWorkflowCatalogue",
    },
  },
  "/api/v1/automation/runs": {
    get: { summary: "Workspace-wide run history", operationId: "listWorkflowRuns" },
  },
  "/api/v1/automation/runs/{runId}": {
    get: { summary: "One run with its per-step results", operationId: "getWorkflowRun" },
  },
  "/api/v1/automation/{id}": {
    get: { summary: "Get a workflow", operationId: "getWorkflow" },
    patch: {
      summary: "Update a workflow",
      operationId: "updateWorkflow",
      requestBody: {
        content: { "application/json": { schema: zodToJsonSchema(updateWorkflowSchema) } },
      },
    },
    delete: { summary: "Soft-delete a workflow", operationId: "deleteWorkflow" },
  },
  "/api/v1/automation/{id}/restore": {
    post: {
      summary: "Restore a deleted workflow, switched off",
      operationId: "restoreWorkflow",
    },
  },
  "/api/v1/automation/{id}/enable": {
    post: {
      summary: "Enable a workflow (requires run_automation)",
      operationId: "enableWorkflow",
    },
  },
  "/api/v1/automation/{id}/disable": {
    post: { summary: "Disable a workflow", operationId: "disableWorkflow" },
  },
  "/api/v1/automation/{id}/run": {
    post: {
      summary: "Queue a manual test run with a sample payload",
      operationId: "runWorkflow",
      requestBody: {
        content: { "application/json": { schema: zodToJsonSchema(runWorkflowSchema) } },
      },
    },
  },
  "/api/v1/automation/{id}/runs": {
    get: { summary: "Run history for one workflow", operationId: "listRunsForWorkflow" },
  },
}

export { workflowEnvelope, workflowListEnvelope, workflowRunListEnvelope }
