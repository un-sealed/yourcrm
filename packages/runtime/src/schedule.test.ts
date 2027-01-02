import { defineMaintenanceJob, JOBS } from "@unsealed-crm/workflows"
import { describe, expect, test } from "bun:test"
import { ensureSchedules, schedules, type Schedule } from "./schedule"

const job = (name: string) => defineMaintenanceJob(name)

/** What BullMQ would keep in Redis, and what was changed. */
function queueWith(...existing: { key: string; every?: number | string; pattern?: string }[]) {
  const changes: string[] = []
  return {
    changes,
    getJobSchedulers: async () => existing,
    upsertJobScheduler: async (name: string, repeat: object) => {
      changes.push(`set ${name} ${JSON.stringify(repeat)}`)
    },
    removeJobScheduler: async (name: string) => changes.push(`remove ${name}`) > 0,
  }
}
const ensure = async (wanted: Schedule[], queue: ReturnType<typeof queueWith>) => {
  await ensureSchedules(wanted, queue as unknown as Parameters<typeof ensureSchedules>[1])
  return queue.changes
}

describe("schedules", () => {
  test("a Redis that has lost everything gets them back", async () => {
    const wanted = [
      { job: job("a"), every: 1_000 },
      { job: job("b"), pattern: "0 3 * * *" },
    ]
    expect(await ensure(wanted, queueWith())).toEqual([
      'set a {"every":1000}',
      'set b {"pattern":"0 3 * * *","tz":"UTC"}',
    ])
  })

  test("what is right is left alone, or the interval would start anew each time", async () => {
    const wanted = [
      { job: job("a"), every: 1_000 },
      { job: job("b"), pattern: "0 3 * * *" },
    ]
    // BullMQ gives numbers back as text.
    const queue = queueWith({ key: "a", every: "1000" }, { key: "b", pattern: "0 3 * * *" })
    expect(await ensure(wanted, queue)).toEqual([])
  })

  test("a changed one is updated, and one that is gone from the code is removed", async () => {
    const queue = queueWith({ key: "a", every: 5_000 }, { key: "old", every: 1_000 })
    expect(await ensure([{ job: job("a"), every: 1_000 }], queue)).toEqual([
      'set a {"every":1000}',
      "remove old",
    ])
  })

  test("the real ones are jobs the worker knows, each once", () => {
    const names = schedules.map((schedule) => schedule.job.name)
    expect(new Set(names).size).toBe(names.length)
    for (const schedule of schedules) expect(JOBS).toContain(schedule.job)
  })
})
