import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import type { Job, Worker } from "bullmq"
import { closeQueues, getQueue, QueueNames } from "./queues"
import { closeRedis, getRedis } from "./redis"
import { createWorker } from "./worker"

/**
 * The real worker on a real Redis, run with
 * `TEST_REDIS_URL=redis://127.0.0.1:6379/15 bun test src/worker.integration.test.ts`.
 * Use a database of its own: the jobs it adds stay in the queue's history.
 *
 * Besides the round trip it pins the two BullMQ rules our job ids depend on,
 * because breaking either one loses jobs rather than failing a build.
 */
const redisUrl = process.env.TEST_REDIS_URL

describe.if(Boolean(redisUrl))("worker on a real Redis", () => {
  let worker: Worker
  const uniqueId = (label: string) => `test.${label}.${crypto.randomUUID()}`

  beforeAll(async () => {
    getRedis(redisUrl)
    worker = createWorker()
    await worker.waitUntilReady()
  })

  afterAll(async () => {
    await worker.close()
    await closeQueues()
    await closeRedis()
  })

  async function finished(job: Job): Promise<string> {
    for (let attempt = 0; attempt < 100; attempt++) {
      const state = await job.getState()
      if (state === "completed" || state === "failed") return state
      await Bun.sleep(50)
    }
    return "still running after 5 seconds"
  }

  test("an example.ping job is picked up, run and its result kept", async () => {
    const queue = getQueue(QueueNames.Default)
    const job = await queue.add("example.ping", { message: "hello" })
    expect(await finished(job)).toBe("completed")
    expect((await queue.getJob(job.id!))?.returnvalue).toEqual({ echoed: "hello" })
  })

  test("a job with bad input fails instead of being dropped", async () => {
    const queue = getQueue(QueueNames.Default)
    const job = await queue.add("example.ping", { message: "" }, { attempts: 1 })
    expect(await finished(job)).toBe("failed")
  })

  test("job ids are joined with '.', because BullMQ refuses ':'", async () => {
    const queue = getQueue(QueueNames.Default)
    const payload = { message: "id" }
    const id = uniqueId("workspace.workflow.event")
    expect((await queue.add("example.ping", payload, { jobId: id })).id).toBe(id)
    await expect(
      queue.add("example.ping", payload, { jobId: "automation.run:workspace:workflow:event" }),
    ).rejects.toThrow("Custom Id cannot contain :")
  })

  test("adding an id that is still in the history does nothing", async () => {
    const queue = getQueue(QueueNames.Default)
    const jobId = uniqueId("once")
    expect(await finished(await queue.add("example.ping", { message: "first" }, { jobId }))).toBe(
      "completed",
    )
    await queue.add("example.ping", { message: "second" }, { jobId })
    await Bun.sleep(200)
    expect((await queue.getJob(jobId))?.returnvalue).toEqual({ echoed: "first" })
  })
})
