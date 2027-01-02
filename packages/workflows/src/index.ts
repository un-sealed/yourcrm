import type { JobDefinition } from "./job"
import { aiAgentRunJob, conversationAnalysisJob } from "./jobs/ai"
import { automationRunJob } from "./jobs/automation"
import { campaignSendBatchJob } from "./jobs/campaigns"
import { eventDispatchJob } from "./jobs/events"
import { automationReconcileJob, outboxRelayJob, webhookReconcileJob } from "./jobs/maintenance"
import { sequenceStepJob } from "./jobs/sequences"
import { webhookDeliverJob } from "./jobs/webhooks"

/**
 * The contracts of all background work: which jobs exist, in which queue, what
 * they carry and how often they are tried.
 *
 * Nothing here talks to Redis or knows BullMQ. That is `packages/runtime`, so
 * another queue system would mean changes there and nowhere else. What a job
 * decides is up to its domain service in `packages/crm`.
 */
export { ALL_QUEUES, QueueNames } from "./queues"
export type { QueueName } from "./queues"
export { defineJob, jobKey } from "./job"
export type { JobDefinition, JobOptions } from "./job"

export * from "./jobs/ai"
export * from "./jobs/automation"
export * from "./jobs/campaigns"
export * from "./jobs/events"
export * from "./jobs/maintenance"
export * from "./jobs/sequences"
export * from "./jobs/webhooks"

/** Every job there is. The worker refuses to start when one has no handler. */
export const JOBS: readonly JobDefinition[] = [
  eventDispatchJob,
  automationRunJob,
  webhookDeliverJob,
  sequenceStepJob,
  campaignSendBatchJob,
  aiAgentRunJob,
  conversationAnalysisJob,
  outboxRelayJob,
  automationReconcileJob,
  webhookReconcileJob,
]
