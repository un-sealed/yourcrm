import { z } from "zod"
import { defineJob, jobKey } from "../job"
import { QueueNames } from "../queues"

export const automationRunPayloadSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  workflowId: z.string().min(1).max(128),
  runId: z.string().min(1).max(128),
  /** Id of the event that caused the run. One run per workflow and event. */
  triggerEventId: z.string().min(1).max(128),
  depth: z.number().int().min(0).max(100),
  /**
   * The limit is a rule of `packages/crm/src/automation`. It travels with the
   * job, because a second constant here would be a second truth.
   */
  maxDepth: z.number().int().min(0).max(100),
  correlationId: z.string().max(128).optional(),
})

export type AutomationRunPayload = z.infer<typeof automationRunPayloadSchema>

/** Execute one run of a workflow that the dispatcher has recorded. */
export const automationRunJob = defineJob<AutomationRunPayload>({
  name: "automation.run",
  queue: QueueNames.Automation,
  schema: automationRunPayloadSchema,
  jobId: ({ workflowId, triggerEventId }) => jobKey("automation.run", workflowId, triggerEventId),
  options: { attempts: 5, backoff: { type: "exponential", delayMs: 5_000 } },
})
