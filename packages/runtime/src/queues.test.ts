import { automationRunJob, webhookDeliverJob } from "@unsealed-crm/workflows"
import { describe, expect, test } from "bun:test"
import { enqueueJob, jobOptionsFor } from "./queues"

const delivery = {
  workspaceId: "ws",
  subscriptionId: "sub",
  deliveryId: "del",
  eventId: "evt",
  eventName: "deal.won",
  attempt: 2,
}
const now = Date.parse("2027-01-02T12:00:30Z")

describe("job options", () => {
  test("the same work has the same id, and the retries of its definition", () => {
    const options = jobOptionsFor(webhookDeliverJob, delivery, {}, now)
    expect(options).toEqual({
      jobId: webhookDeliverJob.jobId(delivery),
      attempts: webhookDeliverJob.options.attempts,
      backoff: { type: "exponential", delay: webhookDeliverJob.options.backoff.delayMs },
    })
  })

  test("lost work gets a new id, but not more than one a minute", () => {
    const idAt = (at: number) =>
      jobOptionsFor(webhookDeliverJob, delivery, { again: true }, at).jobId
    expect(idAt(now)).not.toBe(webhookDeliverJob.jobId(delivery))
    expect(idAt(now)).toBe(idAt(now + 10_000))
    expect(idAt(now)).not.toBe(idAt(now + 60_000))
    expect(idAt(now)).not.toContain(":")
  })

  test("work for later waits, and overdue work starts at once", () => {
    const delayAt = (runAt: string) =>
      jobOptionsFor(webhookDeliverJob, delivery, { runAt: new Date(runAt) }, now).delay
    expect(delayAt("2027-01-02T12:01:00Z")).toBe(30_000)
    expect(delayAt("2027-01-02T11:00:00Z")).toBe(0)
  })

  test("a payload that does not fit is a mistake in the code, and is not swallowed", async () => {
    await expect(enqueueJob(automationRunJob, { workspaceId: "ws" } as never)).rejects.toThrow()
  })
})
