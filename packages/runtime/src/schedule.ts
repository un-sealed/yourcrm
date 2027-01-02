import {
  automationReconcileJob,
  outboxRelayJob,
  QueueNames,
  webhookReconcileJob,
  type JobDefinition,
  type MaintenancePayload,
} from "@unsealed-crm/workflows"
import type { Queue } from "bullmq"
import { getQueue } from "./queues"

/**
 * The repeating jobs. Each turn runs once, however many workers there are.
 *
 * `every` is in milliseconds, `pattern` is a cron pattern in UTC.
 */
export type Schedule = {
  job: JobDefinition<MaintenancePayload>
} & ({ every: number } | { pattern: string })

const SECOND = 1_000
const MINUTE = 60 * SECOND

export const schedules: readonly Schedule[] = [
  // Short, because what waits there is delayed already. It is empty normally.
  { job: outboxRelayJob, every: 15 * SECOND },
  { job: automationReconcileJob, every: MINUTE },
  { job: webhookReconcileJob, every: MINUTE },
]

type ScheduleQueue = Pick<Queue, "getJobSchedulers" | "upsertJobScheduler" | "removeJobScheduler">

/**
 * Make Redis hold exactly the schedules above.
 *
 * The worker calls it at startup and then again and again: a Redis that lost
 * its data has lost the schedules too, and with them everything that would
 * find the lost work. What is right already is left alone, because writing a
 * schedule starts its interval anew.
 */
export async function ensureSchedules(
  wanted: readonly Schedule[] = schedules,
  queue: ScheduleQueue = getQueue(QueueNames.Maintenance),
): Promise<void> {
  const existing = new Map(
    (await queue.getJobSchedulers()).map((scheduler) => [scheduler.key, scheduler]),
  )
  for (const schedule of wanted) {
    const { name } = schedule.job
    const current = existing.get(name)
    existing.delete(name)
    const repeat =
      "every" in schedule ? { every: schedule.every } : { pattern: schedule.pattern, tz: "UTC" }
    const isCurrent =
      current !== undefined &&
      ("every" in schedule
        ? Number(current.every) === schedule.every
        : current.pattern === schedule.pattern)
    if (!isCurrent) {
      await queue.upsertJobScheduler(name, repeat, {
        name,
        data: {},
        opts: { attempts: 1, removeOnComplete: true, removeOnFail: { count: 100 } },
      })
    }
  }
  for (const name of existing.keys()) await queue.removeJobScheduler(name)
}
