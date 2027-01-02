import { asc, inArray } from "drizzle-orm"
import type { Database } from "../client"
import { eventOutbox, type EventOutboxRow } from "../schema/event-outbox"

/** See `schema/event-outbox.ts`. Used by `packages/runtime` only. */
export function createEventOutboxRepository() {
  return {
    /** Storing the same event twice keeps one row. */
    async add(
      db: Database,
      workspaceId: string,
      input: { eventId: string; event: unknown },
    ): Promise<void> {
      await db
        .insert(eventOutbox)
        .values({ workspaceId, eventId: input.eventId, event: input.event })
        .onConflictDoNothing({ target: eventOutbox.eventId })
    },

    /** The events that wait longest, of all workspaces. */
    async listWaiting(db: Database, limit: number): Promise<EventOutboxRow[]> {
      return db
        .select()
        .from(eventOutbox)
        .orderBy(asc(eventOutbox.createdAt), asc(eventOutbox.id))
        .limit(limit)
    },

    /** They are in the queue now. */
    async remove(db: Database, ids: string[]): Promise<void> {
      if (ids.length === 0) return
      await db.delete(eventOutbox).where(inArray(eventOutbox.id, ids))
    },
  }
}

export type EventOutboxRepository = ReturnType<typeof createEventOutboxRepository>
