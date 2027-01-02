import { NotificationEvents, type DomainEvent, type EventBus } from "@unsealed-crm/events"
import { captureException, logger } from "@unsealed-crm/observability"
import { withProducer } from "./queues"
import { createRedis } from "./redis"

/**
 * Live updates for one person, whichever API process holds their connection.
 *
 * Everything is addressed to a person in a workspace, never to a workspace:
 * what one member is told is nobody else's business. It travels through Redis
 * pub/sub, which keeps nothing. Whoever is not connected, or while Redis is
 * away, sees the change at the next poll.
 */
export type RealtimeMessage = { type: string } & Record<string, unknown>

export type RealtimeDelivery = { workspaceId: string; userId: string; message: RealtimeMessage }

/** Pub/sub ignores the database number, so two installations would hear each other. */
const channelOf = (redis: { options: { db?: number } }) =>
  `unsealed-crm:${redis.options.db ?? 0}:realtime`

/** Best effort, and never an error for the caller. */
export async function publishToUser(
  workspaceId: string,
  userId: string,
  message: RealtimeMessage,
): Promise<void> {
  const delivery: RealtimeDelivery = { workspaceId, userId, message }
  try {
    await withProducer((redis) => redis.publish(channelOf(redis), JSON.stringify(delivery)))
  } catch (err) {
    logger.debug("realtime_not_published", { type: message.type, error: err })
  }
}

/**
 * Receive the messages for everybody. The API does this once at startup and
 * passes each on to the connections of that person. Returns the way to stop.
 */
export function subscribeRealtime(
  handler: (delivery: RealtimeDelivery) => void,
): () => Promise<void> {
  const redis = createRedis("subscriber")
  redis.on("message", (_channel, text) => {
    try {
      handler(JSON.parse(text) as RealtimeDelivery)
    } catch (err) {
      captureException(err, { msg: "realtime_message_failed" })
    }
  })
  // It waits for the first connection, and ioredis repeats it after every
  // reconnect.
  redis.subscribe(channelOf(redis)).catch(() => undefined)
  return async () => {
    await redis.unsubscribe().catch(() => undefined)
  }
}

const NOTIFICATION_CHANGES: ReadonlySet<string> = new Set([
  NotificationEvents.Created,
  NotificationEvents.Read,
  NotificationEvents.AllRead,
  NotificationEvents.Deleted,
])

/**
 * Tell a person at once when their notifications change. Attach it once at
 * startup, next to the event publisher. It does not go through the worker:
 * seconds later it would be worth nothing.
 */
export function attachRealtimePublisher(bus: EventBus, publish = publishToUser): () => void {
  return bus.on("*", async (event) => {
    if (!NOTIFICATION_CHANGES.has(event.event)) return
    const userId = notificationOwner(event)
    if (userId === null) return
    await publish(event.workspaceId, userId, {
      type: event.event,
      entityId: event.entityId,
      after: event.after,
      timestamp: event.timestamp,
    })
  })
}

/**
 * Whose notification it is. Not the actor: for a new one that is whoever
 * caused it. Only "mark all as read" has no record, and everybody can do that
 * for themselves only.
 */
function notificationOwner(event: DomainEvent): string | null {
  const record = (event.after ?? event.before) as { userId?: unknown } | null | undefined
  if (typeof record?.userId === "string") return record.userId
  return event.event === NotificationEvents.AllRead ? (event.actorId ?? null) : null
}
