import {
  createNotificationsService,
  type NotificationsService,
} from "@unsealed-crm/crm/src/notifications"
import { getDb, writeAudit, type NotificationPreference } from "@unsealed-crm/database"
import { createNotificationPreferencesRepository } from "@unsealed-crm/database/src/repositories/notification-preferences-repository"
import { createNotificationsRepository } from "@unsealed-crm/database/src/repositories/notifications-repository"
import { getEventBus } from "@unsealed-crm/events"
import { lazyService } from "./lazy"
import type { ServiceOptions } from "./tasks"

/**
 * Drizzle infers `categories` (jsonb) as `unknown`; the domain port wants
 * `Record<string, Partial<NotificationChannelToggles>>`. This is the one
 * spot that narrows it: the database layer stays generic, the domain layer
 * stays typed.
 */
function toPreferenceRecord(row: NotificationPreference) {
  return {
    ...row,
    categories: (row.categories ?? {}) as Record<
      string,
      Partial<{ in_app: boolean; email: boolean; push: boolean; sms: boolean }>
    >,
  }
}

/**
 * Everything that tells a person something goes through this service. It asks
 * for their preferences and quiet hours first. Writing `notifications` rows
 * past it would ignore both.
 */
export function createDefaultNotificationsService(
  options: ServiceOptions = {},
): NotificationsService {
  const db = getDb()
  const repository = createNotificationsRepository()
  const preferencesRepository = createNotificationPreferencesRepository()
  return createNotificationsService({
    store: {
      list: (workspaceId, userId, query) => repository.list(db, { workspaceId, userId, ...query }),
      countUnread: (workspaceId, userId) => repository.countUnread(db, workspaceId, userId),
      findById: (workspaceId, userId, id) => repository.findById(db, workspaceId, userId, id),
      create: (workspaceId, input, actorId) => repository.create(db, workspaceId, input, actorId),
      markRead: (workspaceId, userId, id) => repository.markRead(db, workspaceId, userId, id),
      markAllRead: (workspaceId, userId) => repository.markAllRead(db, workspaceId, userId),
      softDelete: (workspaceId, userId, id, actorId) =>
        repository.softDelete(db, workspaceId, userId, id, actorId),
    },
    preferencesStore: {
      get: async (workspaceId, userId) => {
        const row = await preferencesRepository.get(db, workspaceId, userId)
        return row ? toPreferenceRecord(row) : null
      },
      upsert: async (workspaceId, userId, patch, actorId) =>
        toPreferenceRecord(
          await preferencesRepository.upsert(db, workspaceId, userId, patch, actorId),
        ),
    },
    audit: async (input) => {
      await writeAudit(db, { ...input, source: input.source ?? options.auditSource ?? "user" })
    },
    events: getEventBus(),
  })
}

export const getNotificationsService = lazyService(() => createDefaultNotificationsService())
