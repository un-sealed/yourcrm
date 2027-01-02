import {
  createWorkflowAutomationService,
  WorkflowActionError,
  WORKFLOW_TARGET_UPDATED_EVENTS,
  type WorkflowActionExecutorPort,
  type WorkflowAutomationService,
} from "@unsealed-crm/crm/src/automation"
import { getDb, writeAudit } from "@unsealed-crm/database"
import {
  createAutomationRepository,
  type CreateWorkflowInput,
  type UpdateWorkflowInput,
} from "@unsealed-crm/database/src/repositories/automation-repository"
import { findWorkspaceRecordVisibility } from "@unsealed-crm/database/src/schema/auth"
import { databaseErrorCode, isQueryError } from "@unsealed-crm/database/src/postgres-errors"
import { createEvent, getEventBus } from "@unsealed-crm/events"
import { captureException } from "@unsealed-crm/observability"
import { automationRunJob } from "@unsealed-crm/workflows"
import { enqueueJob } from "../queues"
import { lazyService } from "./lazy"
import { currentRoleOf } from "./members"
import { createDefaultNotificationsService } from "./notifications"
import { createDefaultTasksService } from "./tasks"

/**
 * Action bindings. Every action reaches the owning module through that
 * module's own contract: `create_task` and `notify` go through the DOMAIN
 * SERVICES (so those re-check the owner's permission, respect what the
 * recipient wants to hear, and emit their events themselves), and the record
 * and tag writes go through the allowlisted repository helpers in
 * `automation-repository.ts`.
 *
 * Each write emits the owning module's event constant and an audit row
 * with `source: "automation"`, so an automated change is indistinguishable
 * from a hand edit downstream — except that it is attributable.
 */
function defaultExecutor(): WorkflowActionExecutorPort {
  const db = getDb()
  const repository = createAutomationRepository()
  const tasks = createDefaultTasksService({ auditSource: "automation" })
  const notifications = createDefaultNotificationsService({ auditSource: "automation" })
  const bus = getEventBus()

  return {
    createTask: async (ctx, input) => {
      const task = await tasks.create(ctx, {
        title: input.title,
        description: input.description ?? null,
        priority: input.priority ?? null,
        dueDate: input.dueDate ?? null,
        assigneeId: input.assigneeId ?? null,
        ...(input.target?.entityType === "person" ? { personId: input.target.entityId } : {}),
        ...(input.target?.entityType === "company" ? { companyId: input.target.entityId } : {}),
        ...(input.target?.entityType === "deal" ? { dealId: input.target.entityId } : {}),
      })
      return { taskId: String(task.id) }
    },

    updateRecordField: async (ctx, target, field, value) => {
      const { recordId, record } = await repository.updateTargetField(
        db,
        ctx.workspaceId,
        target,
        field,
        value,
        ctx.actorId,
      )
      const eventName = WORKFLOW_TARGET_UPDATED_EVENTS[target.entityType]
      if (eventName !== undefined) {
        await bus.emit(
          createEvent({
            event: eventName,
            workspaceId: ctx.workspaceId,
            actorId: ctx.actorId,
            actorType: "automation",
            entityType: target.entityType,
            entityId: target.entityId,
            // All of it, as after a change by hand: whoever reacts to the event
            // looks at other fields too, and at whose record it is.
            after: record,
            // Carries the cascade chain — see loop protection.
            ...(ctx.correlationId === undefined ? {} : { correlationId: ctx.correlationId }),
          }),
        )
      }
      await writeAudit(db, {
        workspaceId: ctx.workspaceId,
        actorId: ctx.actorId,
        action: "update",
        object: target.entityType,
        recordId,
        after: { [field]: value },
        correlationId: ctx.correlationId ?? null,
        source: "automation",
      })
      return { recordId }
    },

    addTag: async (ctx, target, tag) => {
      const result = await repository.attachTagByName(db, ctx.workspaceId, target, tag, ctx.actorId)
      await writeAudit(db, {
        workspaceId: ctx.workspaceId,
        actorId: ctx.actorId,
        action: "tag",
        object: target.entityType,
        recordId: target.entityId,
        after: { tag },
        correlationId: ctx.correlationId ?? null,
        source: "automation",
      })
      return result
    },

    notify: async (ctx, input) => {
      const created = await notifications.create(ctx, input)
      return { notificationId: created?.id ?? null }
    },
  }
}

/**
 * Why an action failed is shown in the run history and sent to webhooks. What
 * the database says about a failed query is SQL: that belongs in our log.
 */
export function withReadableErrors(
  executor: WorkflowActionExecutorPort,
): WorkflowActionExecutorPort {
  const readable = async <T>(work: Promise<T>): Promise<T> => {
    try {
      return await work
    } catch (err) {
      if (!isQueryError(err)) throw err
      captureException(err, { msg: "workflow_action_failed" })
      // Class 22 and 23: the value itself was refused. All else is our trouble.
      throw new WorkflowActionError(
        /^2[23]/.test(databaseErrorCode(err) ?? "")
          ? "A value in this step was not accepted. Check the person, the dates and the field it sets."
          : "Something went wrong on our side, so this step was not finished.",
      )
    }
  }
  return {
    createTask: (...args) => readable(executor.createTask(...args)),
    updateRecordField: (...args) => readable(executor.updateRecordField(...args)),
    addTag: (...args) => readable(executor.addTag(...args)),
    notify: (...args) => readable(executor.notify(...args)),
  }
}

export function createDefaultAutomationService(): WorkflowAutomationService {
  const db = getDb()
  const repository = createAutomationRepository()
  return createWorkflowAutomationService({
    store: {
      list: (workspaceId, query) =>
        repository.search(db, {
          workspaceId,
          limit: query.limit,
          cursor: query.cursor,
          order: query.order,
          query: query.query,
          status: query.status,
          triggerEvent: query.triggerEvent,
        }),
      findById: (workspaceId, id) => repository.findById(db, workspaceId, id),
      create: (workspaceId, input, actorId) =>
        repository.create(db, workspaceId, input as unknown as CreateWorkflowInput, actorId),
      update: (workspaceId, id, input, actorId) =>
        repository.update(db, workspaceId, id, input as unknown as UpdateWorkflowInput, actorId),
      softDelete: async (workspaceId, id, actorId) => {
        await repository.softDelete(db, workspaceId, id, actorId)
      },
      restore: async (workspaceId, id) => {
        await repository.restore(db, workspaceId, id)
      },
      listEnabledByTrigger: (workspaceId, triggerEvent) =>
        repository.listEnabledByTrigger(db, workspaceId, triggerEvent),
      markWorkflowRan: async (workspaceId, id) => {
        await repository.markWorkflowRan(db, workspaceId, id)
      },
      createRun: (workspaceId, input) =>
        repository.createRun(db, workspaceId, {
          workflowId: String(input.workflowId),
          triggerEventId: String(input.triggerEventId),
          triggerEvent: String(input.triggerEvent),
          entityType: (input.entityType as string | null) ?? null,
          entityId: (input.entityId as string | null) ?? null,
          triggerPayload: input.triggerPayload,
          status: (input.status as string | null) ?? null,
          depth: Number(input.depth ?? 0),
          parentRunId: (input.parentRunId as string | null) ?? null,
          actorId: (input.actorId as string | null) ?? null,
          correlationId: (input.correlationId as string | null) ?? null,
          error: (input.error as string | null) ?? null,
        }),
      findRunById: (workspaceId, id) => repository.findRunById(db, workspaceId, id),
      listRuns: (workspaceId, query) =>
        repository.searchRuns(db, {
          workspaceId,
          limit: query.limit,
          cursor: query.cursor,
          order: query.order,
          workflowId: query.workflowId,
          status: query.status,
        }),
      claimRun: (workspaceId, id, at) => repository.claimRun(db, workspaceId, id, at),
      updateRun: (workspaceId, id, attempt, patch) =>
        repository.updateRun(db, workspaceId, id, attempt, patch),
      claimRunStep: (workspaceId, input) => repository.claimRunStep(db, workspaceId, input),
      completeRunStep: (workspaceId, id, patch) =>
        repository.completeRunStep(db, workspaceId, id, patch),
      listRunSteps: (workspaceId, runId) => repository.listRunSteps(db, workspaceId, runId),
    },
    audit: async (input) => {
      await writeAudit(db, { ...input, source: input.source ?? "user" })
    },
    events: getEventBus(),
    queue: {
      enqueueWorkflowRun: async (request) => {
        await enqueueJob(automationRunJob, request)
      },
    },
    executor: withReadableErrors(defaultExecutor()),
    // PERMISSION INHERITANCE: the owner's role is read from memberships at
    // run time, so a demotion or removal takes effect on the next run.
    resolveActorRole: currentRoleOf,
    resolveRecordVisibility: (workspaceId) => findWorkspaceRecordVisibility(db, workspaceId),
  })
}

/** The API records and queues runs, the worker starts and executes them. */
export const getAutomationService = lazyService(createDefaultAutomationService)
