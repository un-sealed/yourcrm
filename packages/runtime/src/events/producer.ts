import { getDb } from "@unsealed-crm/database"
import { createEventOutboxRepository } from "@unsealed-crm/database/src/repositories/event-outbox-repository"
import { trimEvent, type DomainEvent, type EventBus } from "@unsealed-crm/events"
import { captureException } from "@unsealed-crm/observability"
import { eventDispatchJob } from "@unsealed-crm/workflows"
import { enqueueJob } from "../queues"

export type EventPublisherPorts = {
  /** False when the queue is out of reach. */
  enqueue(event: DomainEvent): Promise<boolean>
  /** Where the event waits then. `relayOutbox()` fetches it from there. */
  store(event: DomainEvent): Promise<unknown>
}

const defaultPorts: EventPublisherPorts = {
  enqueue: (event) => enqueueJob(eventDispatchJob, { event }),
  store: (event) =>
    createEventOutboxRepository().add(getDb(), event.workspaceId, {
      eventId: event.eventId,
      event,
    }),
}

/**
 * Send every event of this process to the worker. Attach it once at startup,
 * in every process whose services emit events.
 */
export function attachEventPublisher(bus: EventBus, ports = defaultPorts): () => void {
  return bus.on("*", (event) => publishEvent(event, ports))
}

/**
 * The record is saved by now, so whatever happens here must not turn a request
 * that worked into an error. While Redis is away the event waits in Postgres.
 */
async function publishEvent(event: DomainEvent, ports: EventPublisherPorts): Promise<void> {
  try {
    const trimmed = trimEvent(event)
    if (!(await ports.enqueue(trimmed))) await ports.store(trimmed)
  } catch (err) {
    captureException(err, {
      msg: "event_lost",
      event: event.event,
      eventId: event.eventId,
      workspaceId: event.workspaceId,
    })
  }
}
