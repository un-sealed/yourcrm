import type { JobDefinition } from "@unsealed-crm/workflows"
import { UnrecoverableError } from "bullmq"

/** What a handler gets to know about the job it runs, without knowing BullMQ. */
export type JobContext<TPayload> = {
  id: string
  /** 1 for the first try. */
  attempt: number
  /** Replace the stored payload, to remember progress for the next try. */
  updatePayload(payload: TPayload): Promise<void>
}

/** Counters and states for the log line. Ids, never contents. */
export type JobSummary = Record<string, string | number | boolean | null | undefined>

export type JobHandler = {
  definition: JobDefinition
  /** False until somebody builds it, see `notBoundYet()`. */
  bound: boolean
  run(data: unknown, job: JobContext<unknown>): Promise<JobSummary | void>
}

/**
 * Connect a job to what it does. The payload is checked again here: it may
 * have been queued by another version of the product.
 */
export function bindJob<TPayload>(
  definition: JobDefinition<TPayload>,
  handle: (payload: TPayload, job: JobContext<TPayload>) => Promise<JobSummary | void>,
): JobHandler {
  return {
    definition,
    bound: true,
    run: async (data, job) => {
      const payload = definition.schema.safeParse(data)
      if (!payload.success) {
        // The same payload will not fit the next time either.
        throw new UnrecoverableError(`invalid payload: ${payload.error.issues[0]?.path.join(".")}`)
      }
      return handle(payload.data, job)
    },
  }
}

export class JobNotBoundError extends UnrecoverableError {
  readonly code = "JOB_NOT_BOUND"
  constructor(name: string) {
    super(`nothing in this worker carries out '${name}' yet`)
    this.name = "JobNotBoundError"
  }
}

/** For a job whose service is not in this package yet. It fails, and says so. */
export function notBoundYet(definition: JobDefinition): JobHandler {
  return {
    definition,
    bound: false,
    run: async () => {
      throw new JobNotBoundError(definition.name)
    },
  }
}
