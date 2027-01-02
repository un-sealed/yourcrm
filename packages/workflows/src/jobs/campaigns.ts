import { z } from "zod"
import { defineJob, jobKey } from "../job"
import { QueueNames } from "../queues"

export const campaignSendBatchPayloadSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  campaignId: z.string().min(1).max(128),
  batchSize: z.number().int().min(1).max(500),
  /** Counts up while a campaign goes out, so that each batch has its own id. */
  batch: z.number().int().min(0).optional(),
  correlationId: z.string().max(128).optional(),
})

export type CampaignSendBatchPayload = z.infer<typeof campaignSendBatchPayloadSchema>

/** The next part of a campaign's recipients. */
export const campaignSendBatchJob = defineJob<CampaignSendBatchPayload>({
  name: "campaign.send_batch",
  queue: QueueNames.Communications,
  schema: campaignSendBatchPayloadSchema,
  jobId: ({ campaignId, batch }) => jobKey("campaign.send_batch", campaignId, batch ?? 0),
  options: { attempts: 5, backoff: { type: "exponential", delayMs: 10_000 } },
})
