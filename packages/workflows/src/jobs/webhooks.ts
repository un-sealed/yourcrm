import { z } from "zod"
import { defineJob, jobKey } from "../job"
import { QueueNames } from "../queues"

export const webhookDeliverPayloadSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  subscriptionId: z.string().min(1).max(128),
  deliveryId: z.string().min(1).max(128),
  eventId: z.string().min(1).max(128),
  eventName: z.string().min(1).max(128),
  /** The attempt this job will make, starting at 1. */
  attempt: z.number().int().min(1).max(50),
  correlationId: z.string().max(128).optional(),
})

export type WebhookDeliverPayload = z.infer<typeof webhookDeliverPayloadSchema>

/** One attempt to deliver one event to one customer endpoint. */
export const webhookDeliverJob = defineJob<WebhookDeliverPayload>({
  name: "webhook.deliver",
  queue: QueueNames.Webhooks,
  schema: webhookDeliverPayloadSchema,
  // A later attempt is a job of its own, so the attempt is part of the id.
  jobId: ({ deliveryId, attempt }) => jobKey("webhook.deliver", deliveryId, attempt),
  // For our own trouble, such as a database that is away. An endpoint that
  // does not answer is retried by `packages/crm/src/api-webhooks/retry.ts`.
  options: { attempts: 3, backoff: { type: "exponential", delayMs: 5_000 } },
})
