import { getDb } from "@unsealed-crm/database"
import { createEventOutboxRepository } from "@unsealed-crm/database/src/repositories/event-outbox-repository"
import { trimEvent, type DomainEvent, type EventBus } from "@unsealed-crm/events"
import { captureException } from "@unsealed-crm/observability"
import { eventDispatchJob } from "@unsealed-crm/workflows"
import { enqueueJob } from "../queues"

/**
 * Send every event of this process to the worker. Attach it once at startup,
 * in every process whose services emit events.
 */
export function attachEventPublisher(bus: EventBus): () => void {
  return bus.on("*", publishEvent)
}

/**
 * The record is saved by now, so whatever happens here must not turn a request
 * that worked into an error. While Redis is away the event waits in Postgres.
 */
export async function publishEvent(event: DomainEvent): Promise<void> {
  try {
    const trimmed = trimEvent(event)
    if (await enqueueJob(eventDispatchJob, { event: trimmed })) return
    await createEventOutboxRepository().add(getDb(), trimmed.workspaceId, {
      eventId: trimmed.eventId,
      event: trimmed,
    })
  } catch (err) {
    captureException(err, {
      msg: "event_lost",
      event: event.event,
      eventId: event.eventId,
      workspaceId: event.workspaceId,
    })
  }
}
