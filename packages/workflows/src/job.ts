import type { z } from "zod"
import type { QueueName } from "./queues"

/** How often a failing job is tried, and how long to wait in between. */
export type JobOptions = {
  attempts: number
  backoff: { type: "exponential" | "fixed"; delayMs: number }
}

/**
 * Everything both sides of the queue have to agree on. Whoever adds a job and
 * whoever runs it import the same definition, so they cannot drift apart.
 *
 * A payload carries ids, not records: the job reads what is true when it runs,
 * and a deleted person's data does not linger in Redis.
 */
export type JobDefinition<TPayload = unknown> = {
  readonly name: string
  readonly queue: QueueName
  /** Checked when the job is added and again when it runs. */
  readonly schema: z.ZodType<TPayload>
  /**
   * The same work gives the same id, and a job whose id is already waiting is
   * not added twice. This only saves work: what makes running a job twice
   * harmless is the claim in Postgres (see `packages/runtime/README.md`).
   */
  jobId(payload: TPayload): string
  readonly options: JobOptions
}

/** Only ties the types together: the payload type comes from the schema. */
export function defineJob<TPayload>(definition: JobDefinition<TPayload>): JobDefinition<TPayload> {
  return definition
}

/** Joined with '.', because BullMQ refuses an id with ':' in it. */
export function jobKey(...parts: (string | number)[]): string {
  return parts.map((part) => String(part).replaceAll(":", "_")).join(".")
}
