import type { DomainEvent } from "@unsealed-crm/events"
import { logger } from "@unsealed-crm/observability"

/**
 * Something that reacts to domain events.
 *
 * It runs in the worker and gets every event of every workspace, at least
 * once. So it has to
 * - look at `event.event` first and return at once when it does not care,
 * - do nothing when it has handled this `event.eventId` before. A unique index
 *   on the event id, or a claim, is what makes that true,
 * - expect JSON: a date in `before` or `after` is a string.
 *
 * It throws when something went wrong. It is then called again with the same
 * event, and the subscribers that were fine are not.
 */
export type EventSubscriber = {
  /** Stored with the event to remember who is finished, so it has to be unique. */
  name: string
  handle(event: DomainEvent): Promise<unknown>
}

export type EventConsumer = (
  event: DomainEvent,
  /** Who was finished after the previous attempt. */
  done?: readonly string[],
) => Promise<{ done: string[]; failed: string[] }>

/** Gives one event to all subscribers, and says who has to see it again. */
export function createEventConsumer(subscribers: readonly EventSubscriber[]): EventConsumer {
  const names = subscribers.map((subscriber) => subscriber.name)
  if (new Set(names).size !== names.length) {
    throw new Error(`Event subscribers need different names: ${names.join(", ")}`)
  }
  return async (event, done = []) => {
    const finished = new Set(done)
    const failed: string[] = []
    await Promise.all(
      subscribers.map(async (subscriber) => {
        if (finished.has(subscriber.name)) return
        try {
          await subscriber.handle(event)
          finished.add(subscriber.name)
        } catch (err) {
          failed.push(subscriber.name)
          logger.warn("event_subscriber_failed", {
            subscriber: subscriber.name,
            event: event.event,
            eventId: event.eventId,
            workspaceId: event.workspaceId,
            error: err,
          })
        }
      }),
    )
    return { done: [...finished], failed }
  }
}
