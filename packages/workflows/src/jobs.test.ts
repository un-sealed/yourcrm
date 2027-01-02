import { createEvent } from "@unsealed-crm/events"
import { describe, expect, test } from "bun:test"
import {
  ALL_QUEUES,
  aiAgentRunJob,
  automationRunJob,
  campaignSendBatchJob,
  conversationAnalysisJob,
  eventDispatchJob,
  jobKey,
  JOBS,
  outboxRelayJob,
  sequenceStepJob,
  webhookDeliverJob,
} from "./index"

const ids = { workspaceId: "ws", correlationId: "wfrun:1" }
const run = { ...ids, workflowId: "wf", runId: "run", triggerEventId: "evt", depth: 0, maxDepth: 5 }
const delivery = { ...ids, subscriptionId: "sub", eventId: "evt", eventName: "deal.won" }
const event = createEvent({ event: "deal.won", workspaceId: "ws" })

/** One example payload per job, so that a new job has to add its own. */
const EXAMPLES: Record<string, unknown> = {
  "event.dispatch": { event },
  "automation.run": run,
  "webhook.deliver": { ...delivery, deliveryId: "del", attempt: 2 },
  "sequence.step": { ...ids, sequenceId: "seq", enrollmentId: "enr", stepIndex: 3 },
  "campaign.send_batch": { ...ids, campaignId: "camp", batchSize: 50 },
  "ai.agent.run": { ...ids, agentId: "ag", runId: "run", triggerEventId: "manual:1" },
  "conversation_intelligence.analyze": {
    ...{ ...ids, analysisId: "an", actorId: "user", subjectId: "call" },
    ...{ subjectType: "call", analysisType: "summary" },
  },
  "outbox.relay": {},
  "automation.reconcile": {},
  "webhooks.reconcile": {},
}

describe("job definitions", () => {
  test("every job has its own name, a known queue and a payload it accepts", () => {
    expect(new Set(JOBS.map((job) => job.name)).size).toBe(JOBS.length)
    for (const job of JOBS) {
      expect(ALL_QUEUES).toContain(job.queue)
      expect(job.options.attempts).toBeGreaterThan(0)
      expect(job.schema.safeParse(EXAMPLES[job.name]).success).toBe(true)
    }
  })

  test("no id contains ':', which BullMQ refuses", () => {
    for (const job of JOBS) {
      expect(job.jobId(job.schema.parse(EXAMPLES[job.name]))).not.toContain(":")
    }
    expect(jobKey("ai.agent.run", "manual:1", 2)).toBe("ai.agent.run.manual_1.2")
  })

  test("the same work has the same id, different work a different one", () => {
    expect(eventDispatchJob.jobId({ event })).toBe(event.eventId)
    expect(automationRunJob.jobId({ ...run, runId: "another" })).toBe(automationRunJob.jobId(run))
    expect(automationRunJob.jobId({ ...run, triggerEventId: "evt-2" })).not.toBe(
      automationRunJob.jobId(run),
    )
    const attempt = (number: number) =>
      webhookDeliverJob.jobId({ ...delivery, deliveryId: "del", attempt: number })
    expect(attempt(1)).not.toBe(attempt(2))
    const batch = (number: number) =>
      campaignSendBatchJob.jobId({ ...ids, campaignId: "c", batchSize: 5, batch: number })
    expect(batch(1)).not.toBe(batch(2))
    const step = (index: number) =>
      sequenceStepJob.jobId({ ...ids, sequenceId: "s", enrollmentId: "e", stepIndex: index })
    expect(step(0)).not.toBe(step(1))
  })

  test("a payload without its ids is refused", () => {
    expect(automationRunJob.schema.safeParse({ ...run, runId: "" }).success).toBe(false)
    expect(automationRunJob.schema.safeParse({ ...run, depth: -1 }).success).toBe(false)
    expect(eventDispatchJob.schema.safeParse({ event: { event: "deal.won" } }).success).toBe(false)
  })

  test("nothing that is paid for or repeated anyway is retried blindly", () => {
    for (const job of [aiAgentRunJob, conversationAnalysisJob, outboxRelayJob]) {
      expect(job.options.attempts).toBe(1)
    }
  })
})
