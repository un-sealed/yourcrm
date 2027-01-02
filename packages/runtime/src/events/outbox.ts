import { getDb } from "@unsealed-crm/database"
import { createEventOutboxRepository } from "@unsealed-crm/database/src/repositories/event-outbox-repository"
import { logger } from "@unsealed-crm/observability"
import { eventDispatchJob } from "@unsealed-crm/workflows"
import { enqueueJob } from "../queues"

const BATCH = 100
/** What is left after this many batches waits for the next turn. */
const MAX_BATCHES = 50

/**
 * Hand over the events that were stored while Redis was away, oldest first.
 *
 * A crash between queueing and deleting queues an event a second time. That is
 * allowed: everything that reacts to events does it once per event id.
 */
export async function relayOutbox(): Promise<{ relayed: number }> {
  const db = getDb()
  const outbox = createEventOutboxRepository()
  let relayed = 0
  for (let batch = 0; batch < MAX_BATCHES; batch++) {
    const waiting = await outbox.listWaiting(db, BATCH)
    const done: string[] = []
    for (const row of waiting) {
      const payload = eventDispatchJob.schema.safeParse({ event: row.event })
      if (!payload.success) {
        // It would stop everything behind it for ever.
        logger.error("outbox_event_unreadable", { eventId: row.eventId })
      } else if (!(await enqueueJob(eventDispatchJob, payload.data))) {
        break
      } else {
        relayed += 1
      }
      done.push(row.id)
    }
    await outbox.remove(db, done)
    if (done.length < BATCH) break
  }
  return { relayed }
}
