import { z } from "zod"
import { defineJob, jobKey, type JobOptions } from "../job"
import { QueueNames } from "../queues"

/**
 * Once. An AI call costs money and a retry would pay for it again. Whoever
 * runs these jobs decides which failures happened before the first call.
 */
const NO_BLIND_RETRY: JobOptions = { attempts: 1, backoff: { type: "fixed", delayMs: 0 } }

export const aiAgentRunPayloadSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  agentId: z.string().min(1).max(128),
  runId: z.string().min(1).max(128),
  /** Id of the event that woke the agent, or `manual:<uuid>`. */
  triggerEventId: z.string().min(1).max(128),
  correlationId: z.string().max(128).optional(),
})

export type AiAgentRunPayload = z.infer<typeof aiAgentRunPayloadSchema>

/** One run of an AI agent. It only ever proposes changes. */
export const aiAgentRunJob = defineJob<AiAgentRunPayload>({
  name: "ai.agent.run",
  queue: QueueNames.Ai,
  schema: aiAgentRunPayloadSchema,
  jobId: ({ agentId, triggerEventId }) => jobKey("ai.agent.run", agentId, triggerEventId),
  options: NO_BLIND_RETRY,
})

export const conversationAnalysisPayloadSchema = z.object({
  workspaceId: z.string().min(1).max(128),
  /** The `conversation_analyses` row to fill in. */
  analysisId: z.string().min(1).max(128),
  subjectType: z.enum(["email_thread", "whatsapp_conversation", "call"]),
  subjectId: z.string().min(1).max(128),
  analysisType: z.enum(["summary", "sentiment", "action_items", "key_topics"]),
  /** Whose permissions the analysis has. Never a role: that is looked up. */
  actorId: z.string().min(1).max(128),
  correlationId: z.string().max(128).nullish(),
})

export type ConversationAnalysisPayload = z.infer<typeof conversationAnalysisPayloadSchema>

/** One AI analysis of an email thread, a WhatsApp conversation or a call. */
export const conversationAnalysisJob = defineJob<ConversationAnalysisPayload>({
  name: "conversation_intelligence.analyze",
  queue: QueueNames.Ai,
  schema: conversationAnalysisPayloadSchema,
  jobId: ({ analysisId }) => jobKey("conversation_intelligence.analyze", analysisId),
  options: NO_BLIND_RETRY,
})
