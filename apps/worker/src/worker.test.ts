import { createEvent } from "@unsealed-crm/events"
import { initObservability } from "@unsealed-crm/observability"
import { jobHandlers } from "@unsealed-crm/runtime"
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { ALL_QUEUES, QueueNames } from "@unsealed-crm/workflows"
import { UnrecoverableError, type Job } from "bullmq"
import { idsOf, optionsFor, reportFailure, startWorker } from "./worker"

describe("starting", () => {
  test("is refused when a job has no handler, before anything is connected", () => {
    expect(() => startWorker(jobHandlers.slice(2))).toThrow(
      "No handler for: event.dispatch, automation.run",
    )
  })
})

test("an event outlives several crashes, because it exists only in its job", () => {
  // BullMQ gives a job up that loses its worker more often than this.
  expect(optionsFor(QueueNames.Events).maxStalledCount).toBeGreaterThanOrEqual(5)
  for (const queue of ALL_QUEUES) expect(optionsFor(queue).concurrency).toBeGreaterThan(0)
})

describe("ids for the log", () => {
  test("are taken from the payload, and nothing else is", () => {
    expect(
      idsOf({ workspaceId: "ws", runId: "run", stepIndex: 3, eventName: "deal.won", note: "x" }),
    ).toEqual({ workspaceId: "ws", runId: "run" })
  })

  test("an event brings its own", () => {
    const event = createEvent({
      event: "person.created",
      workspaceId: "ws",
      entityId: "person",
      after: { ownerId: "somebody" },
    })
    expect(idsOf({ event, done: [] })).toEqual({
      eventId: event.eventId,
      workspaceId: "ws",
      entityId: "person",
    })
  })

  test("whatever a broken job carries, this never fails", () => {
    for (const data of [undefined, null, "text", 1, [], { event: null }]) {
      expect(idsOf(data)).toEqual({})
    }
  })
})

describe("a job that failed", () => {
  const lines: string[] = []
  beforeEach(() => {
    lines.length = 0
    initObservability({ service: "test", write: (line) => lines.push(line) })
  })
  afterEach(() => initObservability({ service: "test" }))

  const job = (attemptsMade: number) =>
    ({
      name: "webhook.deliver",
      id: "1",
      data: { workspaceId: "ws", deliveryId: "del", note: "private" },
      opts: { attempts: 3 },
      attemptsMade,
    }) as Job
  const reported = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>)

  test("is a warning while it will be tried again", () => {
    reportFailure(job(1), new Error("no database"))
    expect(reported()).toMatchObject([
      {
        ...{ level: "warn", msg: "job_will_be_retried", job: "webhook.deliver", jobId: "1" },
        ...{ workspaceId: "ws", deliveryId: "del", attempt: 1, attempts: 3 },
      },
    ])
  })

  test("is an error once nobody tries it again", () => {
    reportFailure(job(3), new Error("no database"))
    reportFailure(job(1), new UnrecoverableError("will never work"))
    // BullMQ does not know the job any more when its worker has died twice.
    reportFailure(undefined, new Error("job stalled more than allowable limit"))
    expect(reported()).toMatchObject([
      { level: "error", msg: "job_failed", deliveryId: "del", attempt: 3 },
      { level: "error", msg: "job_failed", deliveryId: "del", attempt: 1 },
      { level: "error", msg: "job_failed" },
    ])
  })

  test("never shows what was in it, also not when the database repeats it", () => {
    const failedQuery = new Error("Failed query: insert into people values ($1)\nparams: Ada")
    reportFailure(job(1), failedQuery)
    reportFailure(job(3), failedQuery)
    expect(lines).toHaveLength(2)
    for (const line of lines) {
      expect(line).not.toContain("private")
      expect(line).not.toContain("Ada")
    }
  })
})
