import { z } from "zod"
import { defineJob, jobKey, type JobDefinition } from "../job"
import { QueueNames } from "../queues"

/** Repeating jobs work on whatever is due, so there is nothing to pass on. */
export const maintenancePayloadSchema = z.object({})

export type MaintenancePayload = z.infer<typeof maintenancePayloadSchema>

/** For the jobs in `packages/runtime/src/schedule.ts`. */
export function defineMaintenanceJob(name: string): JobDefinition<MaintenancePayload> {
  return defineJob<MaintenancePayload>({
    name,
    queue: QueueNames.Maintenance,
    schema: maintenancePayloadSchema,
    jobId: () => jobKey(name),
    // The next turn does the same work again, so a retry would only add to it.
    options: { attempts: 1, backoff: { type: "fixed", delayMs: 0 } },
  })
}

/** Hand over the events that were stored while Redis was away. */
export const outboxRelayJob = defineMaintenanceJob("outbox.relay")
/** Queue workflow runs again that nobody is working on. */
export const automationReconcileJob = defineMaintenanceJob("automation.reconcile")
/** Queue webhook deliveries again that nobody is working on. */
export const webhookReconcileJob = defineMaintenanceJob("webhooks.reconcile")
