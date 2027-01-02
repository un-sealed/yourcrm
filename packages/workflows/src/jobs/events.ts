import { eventEnvelopeSchema } from "@unsealed-crm/events"
import { z } from "zod"
import { defineJob, jobKey } from "../job"
import { QueueNames } from "../queues"

export const eventDispatchPayloadSchema = z.object({
  event: eventEnvelopeSchema,
  /** Subscribers that are finished with this event. A retry skips them. */
  done: z.array(z.string()).optional(),
})

export type EventDispatchPayload = z.infer<typeof eventDispatchPayloadSchema>

/** One domain event on its way to everything that reacts to it. */
export const eventDispatchJob = defineJob<EventDispatchPayload>({
  name: "event.dispatch",
  queue: QueueNames.Events,
  schema: eventDispatchPayloadSchema,
  jobId: ({ event }) => jobKey(event.eventId),
  // Over an hour in total. When it gives up, whatever the event should have
  // started never happens, so it has to outlast a database that is restarted.
  options: { attempts: 12, backoff: { type: "exponential", delayMs: 2_000 } },
})
