import { createEvent, getEventBus } from "@unsealed-crm/events"
import type { EventEmitter } from "./ports"

/**
 * The event half of a mutation.
 *
 * Every service announces a change the same way: after the write, with the
 * workspace, whoever made it, the record, and the request it belongs to. This
 * fills those in from the service context, so a module only says what
 * happened and hands over the record before and after.
 *
 * `after` is read by people who never load the record again (notifications,
 * workflow conditions, webhook receivers). It has to carry what they act on:
 * who it belongs to, its status and its name. It must never carry a token, a
 * sign-in link or any other secret, because it leaves the building through
 * webhooks.
 */

/** Where an event comes from. Public pages have a workspace but no actor. */
export type DomainEventOrigin = {
  workspaceId: string
  actorId?: string
  /**
   * Somebody who is not a member, such as a customer in the portal. Kept apart
   * from `actorId` so that the two are never mixed up: the event says
   * `actorType: "integration"`, as the audit rows do.
   */
  externalActorId?: string
  correlationId?: string
}

export type DomainEventInput = {
  /** A constant from `@unsealed-crm/events`, never a literal. */
  event: string
  entityType: string
  entityId: string
  before?: unknown
  after?: unknown
}

export type EmitDomainEvent = (origin: DomainEventOrigin, input: DomainEventInput) => Promise<void>

export function createDomainEventEmitter(events?: EventEmitter): EmitDomainEvent {
  const bus = events ?? getEventBus()
  return (origin, input) =>
    bus.emit(
      createEvent({
        event: input.event,
        workspaceId: origin.workspaceId,
        ...(origin.externalActorId === undefined
          ? { actorId: origin.actorId }
          : { actorId: origin.externalActorId, actorType: "integration" }),
        entityType: input.entityType,
        entityId: input.entityId,
        before: input.before,
        after: input.after,
        correlationId: origin.correlationId,
      }),
    )
}
