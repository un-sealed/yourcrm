import type { ApiWebhooksService } from "@unsealed-crm/crm/src/api-webhooks"
import type { WorkflowAutomationService } from "@unsealed-crm/crm/src/automation"
import { createEvent } from "@unsealed-crm/events"
import { eventDispatchJob, JOBS, webhookDeliverJob } from "@unsealed-crm/workflows"
import { afterEach, describe, expect, mock, test } from "bun:test"
import { UnrecoverableError } from "bullmq"
import { getApiWebhooksService } from "../services/api-webhooks"
import { getAutomationService } from "../services/automation"
import { jobHandlers } from "./index"
import { bindJob, JobNotBoundError, notBoundYet, type JobContext } from "./job"

const event = createEvent({ event: "deal.won", workspaceId: "ws" })

const handlerOf = (name: string) => jobHandlers.find(({ definition }) => definition.name === name)!

function context(attempt = 1) {
  const updatePayload = mock(async (_payload: unknown) => {})
  const job: JobContext<unknown> = { id: "1", attempt, updatePayload }
  return { job, updatePayload }
}

afterEach(() => {
  getAutomationService.replace(null)
  getApiWebhooksService.replace(null)
})

describe("job handlers", () => {
  test("every job has exactly one", () => {
    const handled = jobHandlers.map(({ definition }) => definition.name)
    expect(handled.sort()).toEqual(JOBS.map(({ name }) => name).sort())
  })

  test("one that is not built yet fails for good, and says which", async () => {
    const handler = notBoundYet(webhookDeliverJob)
    expect(handler.bound).toBe(false)
    const error = await handler.run({}, context().job).catch((err: unknown) => err)
    expect(error).toBeInstanceOf(JobNotBoundError)
    expect(error).toBeInstanceOf(UnrecoverableError)
    expect(String(error)).toContain("webhook.deliver")
  })

  test("a payload of another version is refused for good, naming the field and not the value", async () => {
    const handle = mock(async () => {})
    const error = await bindJob(webhookDeliverJob, handle)
      .run({ workspaceId: "ws", deliveryId: 42, note: "private" }, context().job)
      .catch((err: unknown) => err)
    expect(error).toBeInstanceOf(UnrecoverableError)
    expect(String(error)).toContain("subscriptionId")
    expect(String(error)).not.toContain("private")
    expect(handle).not.toHaveBeenCalled()
  })

  test("an event is given again only to the subscriber that failed", async () => {
    const start = mock(async () => {
      if (start.mock.calls.length === 1) throw new Error("no database")
    })
    const send = mock(async () => {})
    getAutomationService.replace({ dispatch: start } as unknown as WorkflowAutomationService)
    getApiWebhooksService.replace({ dispatch: send } as unknown as ApiWebhooksService)
    const handler = handlerOf(eventDispatchJob.name)

    const first = context()
    await expect(handler.run({ event }, first.job)).rejects.toThrow("not finished: automation")
    const [stored] = first.updatePayload.mock.calls[0]!
    expect(stored).toEqual({ event, done: ["webhooks"] })

    expect(await handler.run(stored, context(2).job)).toEqual({ event: "deal.won" })
    expect(start).toHaveBeenCalledTimes(2)
    expect(send).toHaveBeenCalledTimes(1)
  })
})
