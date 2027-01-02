import { z } from "zod"
import { defineJob, jobKey } from "../job"
import { QueueNames } from "../queues"

export const sequenceStepPayloadSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  sequenceId: z.string().min(1).max(128),
  enrollmentId: z.string().min(1).max(128),
  stepIndex: z.number().int().min(0).max(1000),
  correlationId: z.string().max(128).optional(),
})

export type SequenceStepPayload = z.infer<typeof sequenceStepPayloadSchema>

/** The next step of one person in a sales sequence. */
export const sequenceStepJob = defineJob<SequenceStepPayload>({
  name: "sequence.step",
  queue: QueueNames.Communications,
  schema: sequenceStepPayloadSchema,
  jobId: ({ enrollmentId, stepIndex }) => jobKey("sequence.step", enrollmentId, stepIndex),
  options: { attempts: 5, backoff: { type: "exponential", delayMs: 5_000 } },
})
