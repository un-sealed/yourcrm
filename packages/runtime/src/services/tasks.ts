import { createTasksService, type TasksService } from "@unsealed-crm/crm/src/tasks"
import { getDb, writeAudit, type WriteAuditInput } from "@unsealed-crm/database"
import {
  createTasksRepository,
  type CreateTaskInput,
  type UpdateTaskInput,
} from "@unsealed-crm/database/src/repositories/tasks-repository"
import { getEventBus } from "@unsealed-crm/events"
import { lazyService } from "./lazy"

export type ServiceOptions = {
  /** Who the audit log names when a call does not say so itself. Default: `user`. */
  auditSource?: WriteAuditInput["source"]
}

export function createDefaultTasksService(options: ServiceOptions = {}): TasksService {
  const db = getDb()
  const repository = createTasksRepository()
  return createTasksService({
    store: {
      list: (workspaceId, query) =>
        // `mine` is actor-scoped; the service already resolved it to an
        // assignee id before reaching this adapter.
        repository.search(db, {
          visibleTo: query.visibleTo,
          workspaceId,
          limit: query.limit,
          cursor: query.cursor,
          order: query.order,
          query: query.query,
          status: query.status,
          priority: query.priority,
          assigneeId: query.assigneeId,
          overdue: query.overdue,
          dueBefore: query.dueBefore,
          dueAfter: query.dueAfter,
        }),
      findById: (workspaceId, id) => repository.findById(db, workspaceId, id),
      create: (workspaceId, input, actorId) =>
        repository.create(db, workspaceId, input as unknown as CreateTaskInput, actorId),
      update: (workspaceId, id, input, actorId) =>
        repository.update(db, workspaceId, id, input as unknown as UpdateTaskInput, actorId),
      softDelete: async (workspaceId, id, actorId) => {
        await repository.softDelete(db, workspaceId, id, actorId)
      },
      restore: async (workspaceId, id, visibleTo) => {
        await repository.restore(db, workspaceId, id, visibleTo)
      },
    },
    audit: async (input) => {
      await writeAudit(db, { ...input, source: input.source ?? options.auditSource ?? "user" })
    },
    events: getEventBus(),
  })
}

export const getTasksService = lazyService(() => createDefaultTasksService())
