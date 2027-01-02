import { index, jsonb, pgTable, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core"
import { workspaces } from "./core"

/**
 * Events that could not be handed to the worker because Redis was away
 * (migration 0470). The worker relays and deletes them, so this is a waiting
 * room and not a history of events.
 */
export const eventOutbox = pgTable(
  "event_outbox",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "cascade" }),
    eventId: varchar("event_id", { length: 128 }).notNull(),
    /** The whole envelope, see `@unsealed-crm/events`. */
    event: jsonb("event").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("event_outbox_event_uidx").on(t.eventId),
    index("event_outbox_created_idx").on(t.createdAt, t.id),
    index("event_outbox_workspace_idx").on(t.workspaceId),
  ],
)

export type EventOutboxRow = typeof eventOutbox.$inferSelect
