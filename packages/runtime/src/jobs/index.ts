import {
  aiAgentRunJob,
  automationReconcileJob,
  automationRunJob,
  campaignSendBatchJob,
  conversationAnalysisJob,
  eventDispatchJob,
  outboxRelayJob,
  sequenceStepJob,
  webhookDeliverJob,
  webhookReconcileJob,
} from "@unsealed-crm/workflows"
import { createEventConsumer } from "../events/consumer"
import { relayOutbox } from "../events/outbox"
import { eventSubscribers } from "../events/subscribers"
import { getApiWebhooksService } from "../services/api-webhooks"
import { getAutomationService } from "../services/automation"
import { bindJob, notBoundYet, type JobHandler } from "./job"
import { reconcileAutomationRuns, reconcileWebhookDeliveries } from "./reconcile"

const consumeEvent = createEventConsumer(eventSubscribers)

/**
 * What the worker does, one entry per job of `@unsealed-crm/workflows`.
 *
 * To build one that is not bound yet, put its service into `../services` and
 * replace `notBoundYet(job)` by `bindJob(job, handler)`. Until then the job
 * fails at once and the worker's log says so, at startup too.
 */
export const jobHandlers: readonly JobHandler[] = [
  bindJob(eventDispatchJob, async ({ event, done: before }, job) => {
    const { done, failed } = await consumeEvent(event, before)
    if (failed.length > 0) {
      await job.updatePayload({ event, done })
      throw new Error(`not finished: ${failed.join(", ")}`)
    }
    return { event: event.event }
  }),

  bindJob(automationRunJob, async ({ workspaceId, runId }) => {
    const { status, executedSteps } = await getAutomationService().executeRun(workspaceId, runId)
    return { status, executedSteps }
  }),

  bindJob(webhookDeliverJob, async (payload) => {
    const result = await getApiWebhooksService().executeDelivery(payload)
    return { status: result.status, statusCode: result.statusCode, retryInMs: result.retryInMs }
  }),

  notBoundYet(sequenceStepJob),
  notBoundYet(campaignSendBatchJob),
  notBoundYet(aiAgentRunJob),
  notBoundYet(conversationAnalysisJob),

  bindJob(outboxRelayJob, () => relayOutbox()),
  bindJob(automationReconcileJob, () => reconcileAutomationRuns()),
  bindJob(webhookReconcileJob, () => reconcileWebhookDeliveries()),
]
