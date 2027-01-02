import { WORKFLOW_MAX_CASCADE_DEPTH } from "@unsealed-crm/crm/src/automation"
import { getDb } from "@unsealed-crm/database"
import { createApiWebhooksRepository } from "@unsealed-crm/database/src/repositories/api-webhooks-repository"
import { createAutomationRepository } from "@unsealed-crm/database/src/repositories/automation-repository"
import { automationRunJob, webhookDeliverJob } from "@unsealed-crm/workflows"
import { enqueueJob } from "../queues"
import { getApiWebhooksService } from "../services/api-webhooks"

/**
 * The safety net below the queue: find rows that say "still to do" or "in
 * progress" although nobody is on them, and queue them again.
 *
 * It happens when Redis lost its data, when a worker was killed, and when the
 * API was stopped between saving a row and queueing its job. A job that is
 * queued again for nothing is harmless, because whoever runs it has to claim
 * the row first.
 */

/** Rows per turn. What is left waits a minute for the next. */
const BATCH = 200

const SECOND = 1_000
const MINUTE = 60 * SECOND

/** A job normally starts within a second. Longer waiting means it is lost. */
const QUEUED_TOO_LONG_MS = 2 * MINUTE
/** A run says that it is alive before every step, and a step takes seconds. */
const RUN_SILENT_MS = 5 * MINUTE
/** An attempt is given up after ten seconds, so this one has no worker any more. */
const DELIVERY_SILENT_MS = 2 * MINUTE

const before = (now: Date, ms: number) => new Date(now.getTime() - ms)

export async function reconcileAutomationRuns(now = new Date()): Promise<{ requeued: number }> {
  const runs = await createAutomationRepository().requeueStaleRuns(getDb(), {
    queuedBefore: before(now, QUEUED_TOO_LONG_MS),
    runningBefore: before(now, RUN_SILENT_MS),
    limit: BATCH,
  })
  for (const run of runs) {
    await enqueueJob(
      automationRunJob,
      {
        workspaceId: run.workspaceId,
        workflowId: run.workflowId,
        runId: run.id,
        triggerEventId: run.triggerEventId,
        depth: run.depth,
        maxDepth: WORKFLOW_MAX_CASCADE_DEPTH,
        ...(run.correlationId === null ? {} : { correlationId: run.correlationId }),
      },
      { again: true },
    )
  }
  return { requeued: runs.length }
}

export async function reconcileWebhookDeliveries(
  now = new Date(),
): Promise<{ requeued: number; interrupted: number }> {
  const db = getDb()
  const repository = createApiWebhooksRepository()
  const service = getApiWebhooksService()

  const interrupted = await repository.listInterruptedDeliveries(db, {
    before: before(now, DELIVERY_SILENT_MS),
    limit: BATCH,
  })
  // This also queues the next attempt, or gives up after the last one.
  for (const delivery of interrupted) await service.recoverInterruptedDelivery(delivery)

  const waiting = await repository.requeueStaleDeliveries(db, {
    before: before(now, QUEUED_TOO_LONG_MS),
    limit: BATCH,
  })
  for (const delivery of waiting) {
    await enqueueJob(
      webhookDeliverJob,
      {
        workspaceId: delivery.workspaceId,
        subscriptionId: delivery.subscriptionId,
        deliveryId: delivery.id,
        eventId: delivery.eventId,
        eventName: delivery.eventName,
        attempt: delivery.attemptCount + 1,
      },
      { again: true },
    )
  }
  return { requeued: waiting.length, interrupted: interrupted.length }
}
