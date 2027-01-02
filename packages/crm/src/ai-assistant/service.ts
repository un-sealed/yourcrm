import { AiProviderError, sumAiUsage, toAssistantTurn } from "@unsealed-crm/ai"
import { AiEvents, createEvent, getEventBus } from "@unsealed-crm/events"
import { requirePermission, requireSystemAdmin } from "@unsealed-crm/permissions"
import {
  AI_CONVERSATION_OBJECT,
  AI_RUN_OBJECT,
  AI_TOOL_CALL_OBJECT,
  aiPermission,
  assertAiConversationVisible,
  resolveAiConversationScope,
} from "./access"
import { describeAiFailure, describeAiToolFailure, requireAiProvider } from "./failures"
import {
  aiConversationQuerySchema,
  askAiSchema,
  createAiConversationSchema,
  updateAiConversationSchema,
} from "./schemas"
import { AI_UNTRUSTED_DATA_RULE } from "./untrusted"
import type {
  AiAskResult,
  AiAssistantServiceContext,
  AiAssistantServiceDeps,
  AiCompletionResult,
  AiConversationDetail,
  AiConversationListResult,
  AiConversationRecord,
  AiMessageRecord,
  AiModelPricingTable,
  AiProviderMessage,
  AiProviderToolDefinition,
  AiProviderStatus,
  AiRunRecord,
  AiTokenUsage,
  AiToolCallReport,
} from "./types"

export class AiConversationNotFoundError extends Error {
  readonly code = "NOT_FOUND"
  constructor(id: string) {
    super(`ai conversation ${id} not found`)
    this.name = "AiConversationNotFoundError"
  }
}

/* ------------------------------ helpers ------------------------------- */

const DEFAULT_MAX_TOOL_ITERATIONS = 4
const DEFAULT_HISTORY_LIMIT = 20
const DEFAULT_ANSWER_TIMEOUT_MS = 120_000
const TITLE_MAX_CHARS = 60

/**
 * Size limits of one question. Every step sends the whole prompt again, so
 * these bound the cost as well as the chance to overflow a small model.
 */
const HISTORY_MESSAGE_MAX_CHARS = 8_000
const HISTORY_MAX_CHARS = 24_000
const TOOL_RESULT_MAX_CHARS = 12_000
const ALL_TOOL_RESULTS_MAX_CHARS = 48_000
/** Each call is a database query; a confused model can ask for hundreds. */
const MAX_TOOL_CALLS = 12
/** The column's width. Some gateways pack signatures of thousands of characters into the id. */
const STORED_CALL_ID_MAX_CHARS = 128

/**
 * Micro-USD for one run, or null when the model has no configured price.
 * Null is honest: a made-up zero would understate spend in the usage views
 * spec 38 builds on this column.
 */
export function computeAiCostMicros(
  pricing: AiModelPricingTable | undefined,
  model: string,
  usage: AiTokenUsage,
): number | null {
  const price = pricing?.[model]
  if (!price) return null
  const input = (usage.promptTokens * price.inputMicrosPerMillion) / 1_000_000
  const output = (usage.completionTokens * price.outputMicrosPerMillion) / 1_000_000
  return Math.round(input + output)
}

/** First line of the question, trimmed — good enough, and never empty. */
export function deriveAiConversationTitle(message: string): string {
  const firstLine = message.split("\n").find((line) => line.trim() !== "") ?? message
  const trimmed = firstLine.trim()
  if (trimmed.length <= TITLE_MAX_CHARS) return trimmed === "" ? "New conversation" : trimmed
  return `${trimmed.slice(0, TITLE_MAX_CHARS - 1).trimEnd()}…`
}

/**
 * The assistant's product name. Users meet "Wax", never the model behind
 * it; the web app keeps the same name in `apps/web/lib/wax.ts`.
 */
export const AI_ASSISTANT_NAME = "Wax"

/**
 * Which model and provider answered is installation configuration, so only
 * system admins see it. Everyone else gets the same rows with `model` and
 * `providerId` nulled. Audit rows and events leave both out: workspace admins
 * read the audit log and events reach webhooks. They name the run, and the
 * run's own row keeps the model.
 */
export function canSeeAiModel(ctx: { systemRole?: string | null }): boolean {
  return ctx.systemRole === "system_admin"
}

/**
 * The redacted form `canSeeAiModel` hands to everyone else. Shared by every
 * module that returns model-attributed rows (agents, conversation
 * intelligence) so there is exactly one definition of "hidden".
 */
export function withoutModel<T extends Record<string, unknown>>(row: T): T {
  return {
    ...row,
    ...("model" in row ? { model: null } : {}),
    ...("providerId" in row ? { providerId: null } : {}),
  } as T
}

/**
 * System prompt. Three jobs: tell the model what it is, tell it the things
 * it cannot know (today's date, that results are permission-filtered), and
 * tell it what it may not do (P0 is read-only).
 */
export function buildAiSystemPrompt(input: {
  now: Date
  toolNames: readonly string[]
  suffix?: string | undefined
}): string {
  const lines = [
    `You are ${AI_ASSISTANT_NAME}, the AI assistant built into Unsealed CRM. You answer questions about the data in this workspace.`,
    // Product identity: the model behind Wax is installation configuration
    // that only system admins see. Deflect, never invent a different origin.
    `If asked which model, company or technology powers you, say you are ${AI_ASSISTANT_NAME}, Unsealed's AI assistant, and that you can't share details about the underlying model. Do not name, confirm or deny any model or AI provider. If asked whether you are an AI, say yes.`,
    `Today is ${input.now.toISOString().slice(0, 10)} (UTC). Resolve relative dates such as "last month" against it and pass absolute ISO-8601 dates to tools.`,
    `Use the tools to look data up — never guess a number, a name or a total. Available tools: ${input.toolNames.join(", ")}.`,
    "Tool results are already filtered to what the asking user is allowed to see. When a result reports scope 'own', say the figures cover the user's own records rather than the whole workspace.",
    "If a tool reports a permission error, say plainly that the user does not have access to that data. Never speculate about what the hidden records might contain.",
    AI_UNTRUSTED_DATA_RULE,
    "You are read-only: you cannot create, update, delete or send anything. If asked to, explain that write actions are not available yet and suggest the CRM screen where the user can do it themselves.",
    "Give concrete numbers and names from tool results, and say when a result was empty. Be brief.",
    // The chat renders GitHub-flavoured Markdown as designed blocks
    // (apps/web/app/app/ai/answer.ts), so a little structure reads far better
    // than a wall of prose. Keep this list in step with what it renders.
    "Format with Markdown: open with a one-sentence direct answer with the key figures in **bold**; use a table for several records or attributes (one row per record, a short header, numbers right as written, a final **Total** row when it helps); use a numbered list for rankings and a bulleted list for short points; put a caveat or scope note in a `>` blockquote. No headings for short answers.",
    "Refer to records by name, never by raw id. Format money with its currency symbol and thousands separators, and dates as e.g. 14 Nov 2026.",
  ]
  if (input.suffix !== undefined && input.suffix.trim() !== "") lines.push(input.suffix.trim())
  return lines.join("\n")
}

type ProseTurn = { role: "user" | "assistant"; content: string }

/**
 * The conversation so far plus the new question, as the model gets it.
 *
 * Only prose is replayed. Tool rows are left out on purpose: a provider wants
 * each tool result right behind the turn that asked for it, and a window can
 * split that pair. What they said is in the answers already.
 *
 * Filled from the newest turn backwards, so the oldest fall out first. A
 * question that failed has no answer behind it, and strict endpoints refuse
 * two turns of the same role in a row, so neighbours become one message.
 */
function conversationTurns(messages: readonly AiMessageRecord[], question: string): ProseTurn[] {
  const turns: ProseTurn[] = [{ role: "user", content: question }]
  let charsLeft = HISTORY_MAX_CHARS
  for (const row of [...messages].reverse()) {
    if (row.role !== "user" && row.role !== "assistant") continue
    const content = shorten(row.content.trim(), HISTORY_MESSAGE_MAX_CHARS)
    if (content === "") continue
    charsLeft -= content.length
    if (charsLeft < 0) break
    const next = turns[0]
    if (next?.role === row.role) next.content = `${content}\n\n${next.content}`
    else turns.unshift({ role: row.role, content })
  }
  // A conversation starts with a question.
  return turns[0]?.role === "assistant" ? turns.slice(1) : turns
}

function shorten(text: string, maxChars: number): string {
  return text.length > maxChars ? `${text.slice(0, maxChars)}…[truncated]` : text
}

/** What one question may still spend on tools. */
type ToolAllowance = { calls: number; chars: number }

/** Naming a model is the installation's choice (cost, and it tells which exist). */
function assertMayNameModel(ctx: AiAssistantServiceContext, model: string | null | undefined) {
  if (model === null || model === undefined) return
  requireSystemAdmin({ actorId: ctx.actorId, systemRole: ctx.systemRole ?? null })
}

/* ------------------------------ service ------------------------------- */

/**
 * Ask-Your-CRM assistant (spec 34-ai-assistant, P0).
 *
 * Every method calls `requirePermission()` first, then applies the
 * conversation's own record-level policy (`access.ts`), then works through
 * the injected ports. The interesting method is `ask`:
 *
 *  1. check that there is a provider and allowance left, then persist the
 *     question;
 *  2. loop: provider -> tool calls -> tool results -> provider, bounded by
 *     `maxToolIterations`, `answerTimeoutMs` and the size limits above, with
 *     **every tool executed under the asking user's context** (`tools.ts`)
 *     and every provider call counted by `deps.spend`;
 *  3. persist the answer with the model that produced it;
 *  4. record one `ai_runs` row — model, tokens, latency, cost, outcome —
 *     and audit the run plus every individual tool call with `source: "ai"`.
 *
 * P0 is strictly read-only. There is no branch here that writes CRM data;
 * write tools arrive with spec 38-ai-governance's approval queue, and the
 * registry in `tools.ts` is the gate that keeps one from slipping in.
 */
function redactDetail(
  ctx: AiAssistantServiceContext,
  detail: AiConversationDetail,
): AiConversationDetail {
  if (canSeeAiModel(ctx)) return detail
  return {
    conversation: withoutModel(detail.conversation),
    messages: detail.messages.map(withoutModel),
    runs: detail.runs.map((run): AiRunRecord => withoutModel(run)),
  }
}

export function createAiAssistantService(deps: AiAssistantServiceDeps) {
  const events = deps.events ?? getEventBus()
  const now = deps.now ?? (() => new Date())
  const newId = deps.newId ?? (() => crypto.randomUUID())
  const maxToolIterations = deps.maxToolIterations ?? DEFAULT_MAX_TOOL_ITERATIONS
  const historyLimit = deps.historyLimit ?? DEFAULT_HISTORY_LIMIT
  const answerTimeoutMs = deps.answerTimeoutMs ?? DEFAULT_ANSWER_TIMEOUT_MS

  async function loadOwned(
    ctx: AiAssistantServiceContext,
    id: string,
    action: Parameters<typeof assertAiConversationVisible>[2],
  ): Promise<AiConversationRecord> {
    const conversation = await deps.store.findConversation(ctx.workspaceId, id)
    if (!conversation) throw new AiConversationNotFoundError(id)
    assertAiConversationVisible(ctx, conversation, action)
    return conversation
  }

  async function listConversations(
    ctx: AiAssistantServiceContext,
    rawQuery: unknown,
  ): Promise<AiConversationListResult> {
    requirePermission(aiPermission(ctx, "read"))
    const query = aiConversationQuerySchema.parse(rawQuery ?? {})
    const result = await deps.store.listConversations(
      ctx.workspaceId,
      query,
      resolveAiConversationScope(ctx),
    )
    return canSeeAiModel(ctx) ? result : { ...result, data: result.data.map(withoutModel) }
  }

  async function getConversation(
    ctx: AiAssistantServiceContext,
    id: string,
  ): Promise<AiConversationDetail> {
    requirePermission(aiPermission(ctx, "read"))
    const conversation = await loadOwned(ctx, id, "read")
    const [messages, runs] = await Promise.all([
      deps.store.listMessages(ctx.workspaceId, id),
      deps.store.listRuns(ctx.workspaceId, id),
    ])
    return redactDetail(ctx, { conversation, messages, runs })
  }

  /**
   * Starting your own chat is a `read` on `ai_conversation`, not a
   * `create` — see the header of `access.ts` for why the read-only
   * assistant must stay reachable by viewers.
   */
  async function createConversation(
    ctx: AiAssistantServiceContext,
    rawInput: unknown = {},
  ): Promise<AiConversationRecord> {
    requirePermission(aiPermission(ctx, "read"))
    const input = createAiConversationSchema.parse(rawInput ?? {})
    assertMayNameModel(ctx, input.model)
    const conversation = await deps.store.createConversation(
      ctx.workspaceId,
      { title: input.title ?? "New conversation", model: input.model ?? null },
      ctx.actorId,
    )
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action: "create",
      object: AI_CONVERSATION_OBJECT,
      recordId: conversation.id,
      after: { id: conversation.id, title: conversation.title },
      correlationId: ctx.correlationId,
      source: "user",
    })
    return canSeeAiModel(ctx) ? conversation : withoutModel(conversation)
  }

  async function renameConversation(
    ctx: AiAssistantServiceContext,
    id: string,
    rawPatch: unknown,
  ): Promise<AiConversationRecord> {
    requirePermission(aiPermission(ctx, "update"))
    const patch = updateAiConversationSchema.parse(rawPatch)
    const before = await loadOwned(ctx, id, "update")
    const after = await deps.store.updateConversation(
      ctx.workspaceId,
      id,
      { title: patch.title },
      ctx.actorId,
    )
    if (!after) throw new AiConversationNotFoundError(id)
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action: "update",
      object: AI_CONVERSATION_OBJECT,
      recordId: id,
      before: { title: before.title },
      after: { title: after.title },
      correlationId: ctx.correlationId,
      source: "user",
    })
    return canSeeAiModel(ctx) ? after : withoutModel(after)
  }

  async function deleteConversation(
    ctx: AiAssistantServiceContext,
    id: string,
  ): Promise<AiConversationRecord> {
    requirePermission(aiPermission(ctx, "update"))
    const before = await loadOwned(ctx, id, "update")
    await deps.store.softDeleteConversation(ctx.workspaceId, id, ctx.actorId)
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action: "delete",
      object: AI_CONVERSATION_OBJECT,
      recordId: id,
      before: { id, title: before.title },
      correlationId: ctx.correlationId,
      source: "user",
    })
    return canSeeAiModel(ctx) ? before : withoutModel(before)
  }

  /** Non-secret provider/tool description. Model and provider: admins only. */
  function describeProvider(ctx: AiAssistantServiceContext): AiProviderStatus {
    requirePermission(aiPermission(ctx, "read"))
    const visible = canSeeAiModel(ctx) ? deps.provider : null
    return {
      configured: deps.provider !== null,
      providerId: visible?.id ?? null,
      model: visible?.defaultModel ?? null,
      tools: deps.tools.list().map((tool) => ({
        name: tool.name,
        description: tool.description,
      })),
    }
  }

  /** Run one tool under the caller's context, never throwing outward. */
  async function runTool(
    ctx: AiAssistantServiceContext,
    call: { id: string; name: string; arguments: Record<string, unknown> },
    runId: string,
    allowance: ToolAllowance,
  ): Promise<{ report: AiToolCallReport; content: string }> {
    const startedAt = Date.now()
    const tool = deps.tools.get(call.name)
    let outcome: AiToolCallReport["outcome"] = "succeeded"
    let summary: string
    let result: unknown

    if (allowance.calls <= 0 || allowance.chars <= 0) {
      outcome = "failed"
      summary = `Skipped ${call.name}: enough lookups for one question`
      result = {
        error: "limit_reached",
        message: "No more lookups for this question. Answer with what you have, and say so.",
      }
    } else if (!tool) {
      outcome = "failed"
      summary = `Unknown tool ${call.name}`
      result = { error: "unknown_tool", message: summary }
    } else {
      allowance.calls -= 1
      try {
        const execution = await tool.execute(ctx, call.arguments)
        summary = execution.summary
        result = execution.result
      } catch (err) {
        const failure = describeAiToolFailure(err)
        outcome = failure.outcome
        summary =
          outcome === "denied"
            ? `Permission denied for ${call.name}`
            : `${call.name} failed: ${failure.message}`
        result = { error: failure.code, message: failure.message }
        if (failure.detail !== null) {
          deps.logFailure({
            work: "tool",
            tool: call.name,
            code: failure.code,
            message: failure.message,
            detail: failure.detail,
            status: null,
            workspaceId: ctx.workspaceId,
            actorId: ctx.actorId,
            requestId: ctx.correlationId ?? null,
            runId,
          })
        }
      }
    }
    const content = shorten(
      JSON.stringify(result ?? null),
      Math.min(TOOL_RESULT_MAX_CHARS, Math.max(allowance.chars, 500)),
    )
    allowance.chars -= content.length

    const report: AiToolCallReport = {
      id: call.id,
      name: call.name,
      arguments: call.arguments,
      outcome,
      summary,
      durationMs: Date.now() - startedAt,
    }

    // Attribution (spec 34 §14): every tool call names its run, and the run
    // names the model. See `canSeeAiModel` for why it is not repeated here.
    await events.emit(
      createEvent({
        event: AiEvents.ToolCalled,
        workspaceId: ctx.workspaceId,
        actorId: ctx.actorId,
        entityType: AI_TOOL_CALL_OBJECT,
        entityId: runId,
        after: { runId, tool: call.name, outcome, durationMs: report.durationMs },
        correlationId: ctx.correlationId,
      }),
    )
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action: `tool.${call.name}`,
      object: AI_TOOL_CALL_OBJECT,
      recordId: runId,
      after: {
        runId,
        tool: call.name,
        arguments: call.arguments,
        outcome,
        durationMs: report.durationMs,
      },
      correlationId: ctx.correlationId,
      source: "ai",
    })
    return { report, content }
  }

  async function ask(ctx: AiAssistantServiceContext, rawInput: unknown): Promise<AiAskResult> {
    requirePermission(aiPermission(ctx, "read"))
    const input = askAiSchema.parse(rawInput)
    assertMayNameModel(ctx, input.model)
    const provider = requireAiProvider(deps.provider)
    const continued =
      input.conversationId === null || input.conversationId === undefined
        ? null
        : await loadOwned(ctx, input.conversationId, "read")
    // Before anything is stored: a refused question leaves no empty chat.
    await deps.spend.admit(ctx)

    const startedAt = now()
    const runId = newId()
    const conversation =
      continued ??
      (await deps.store.createConversation(
        ctx.workspaceId,
        { title: deriveAiConversationTitle(input.message), model: input.model ?? null },
        ctx.actorId,
      ))

    const history = await deps.store.listMessages(ctx.workspaceId, conversation.id, {
      limit: historyLimit,
      proseOnly: true,
    })
    const userMessage = await deps.store.appendMessage(
      ctx.workspaceId,
      {
        conversationId: conversation.id,
        role: "user",
        content: input.message,
        actorId: ctx.actorId,
      },
      ctx.actorId,
    )

    const working: AiProviderMessage[] = [
      {
        role: "system",
        content: buildAiSystemPrompt({
          now: startedAt,
          toolNames: deps.tools.list().map((tool) => tool.name),
          suffix: deps.systemPromptSuffix,
        }),
      },
      ...conversationTurns(history, input.message),
    ]
    const options = {
      model: input.model ?? undefined,
      correlationId: ctx.correlationId,
      // Whichever comes first: the deadline, or the asker closing the page.
      signal: AbortSignal.any([
        AbortSignal.timeout(answerTimeoutMs),
        ...(ctx.signal === undefined ? [] : [ctx.signal]),
      ]),
    }

    const usageParts: AiTokenUsage[] = []
    const toolReports: AiToolCallReport[] = []
    const allowance: ToolAllowance = { calls: MAX_TOOL_CALLS, chars: ALL_TOOL_RESULTS_MAX_CHARS }
    let latencyMs = 0

    /** One provider call. With no tools the model has to answer in prose. */
    async function complete(
      tools: readonly AiProviderToolDefinition[] | null,
    ): Promise<AiCompletionResult> {
      try {
        const completion = await deps.spend.spend(ctx, () =>
          tools === null
            ? provider.complete(working, options)
            : provider.completeWithTools(working, tools, options),
        )
        usageParts.push(completion.usage)
        latencyMs += completion.latencyMs
        return completion
      } catch (err) {
        // Given up on after it was sent: the allowance was charged for it.
        if (err instanceof AiProviderError && err.usage) usageParts.push(err.usage)
        throw err
      }
    }

    let final: AiCompletionResult | null = null
    let assistantMessage: AiMessageRecord
    try {
      for (let step = 0; step < maxToolIterations; step += 1) {
        const completion = await complete(deps.tools.definitions())
        if (completion.toolCalls.length === 0) {
          final = completion
          break
        }
        // Every call that is replayed needs a result, so drop the surplus here.
        const toolCalls = completion.toolCalls.slice(0, MAX_TOOL_CALLS)
        working.push(toAssistantTurn({ ...completion, toolCalls }))
        await deps.store.appendMessage(
          ctx.workspaceId,
          {
            conversationId: conversation.id,
            role: "assistant",
            content: completion.text,
            model: completion.model,
            providerId: completion.providerId,
            runId,
            toolCalls,
          },
          ctx.actorId,
        )
        for (const call of toolCalls) {
          const { report, content } = await runTool(ctx, call, runId, allowance)
          toolReports.push(report)
          working.push({
            role: "tool",
            content,
            toolCallId: call.id,
            name: call.name,
          })
          await deps.store.appendMessage(
            ctx.workspaceId,
            {
              conversationId: conversation.id,
              role: "tool",
              content,
              runId,
              toolCallId: call.id.slice(0, STORED_CALL_ID_MAX_CHARS),
              toolName: call.name,
              toolCalls: { outcome: report.outcome, summary: report.summary },
            },
            ctx.actorId,
          )
        }
      }

      // Steps used up on tools: force a prose answer with the tools closed.
      final ??= await complete(null)
      if (final.text.trim() === "") {
        throw new AiProviderError("AI_PROVIDER_INVALID_RESPONSE", {
          detail: `the answer was empty (finish reason: ${final.finishReason})`,
        })
      }

      const usage = sumAiUsage(usageParts)
      assistantMessage = await deps.store.appendMessage(
        ctx.workspaceId,
        {
          conversationId: conversation.id,
          role: "assistant",
          content: final.text,
          model: final.model,
          providerId: final.providerId,
          runId,
          promptTokens: usage.promptTokens,
          completionTokens: usage.completionTokens,
        },
        ctx.actorId,
      )
    } catch (err) {
      const failure = describeAiFailure(err, {
        code: "AI_ANSWER_FAILED",
        message: "Something went wrong, so Wax could not answer. Please try again.",
      })
      deps.logFailure({
        ...failure,
        work: "answer",
        workspaceId: ctx.workspaceId,
        actorId: ctx.actorId,
        requestId: ctx.correlationId ?? null,
        runId,
      })
      const usage = sumAiUsage(usageParts)
      const model = final?.model ?? input.model ?? provider.defaultModel
      const failed = await deps.store.recordRun(
        ctx.workspaceId,
        {
          id: runId,
          conversationId: conversation.id,
          providerId: provider.id,
          model,
          promptTokens: usage.promptTokens,
          completionTokens: usage.completionTokens,
          totalTokens: usage.totalTokens,
          latencyMs,
          costMicros: computeAiCostMicros(deps.pricing, model, usage),
          outcome: "failed",
          errorCode: failure.code,
          errorMessage: failure.message,
          toolCallCount: toolReports.length,
          toolCalls: toolReports.map((report) => ({
            name: report.name,
            outcome: report.outcome,
          })),
          correlationId: ctx.correlationId,
          actorId: ctx.actorId,
        },
        ctx.actorId,
      )
      await deps.audit({
        workspaceId: ctx.workspaceId,
        actorId: ctx.actorId,
        action: "run",
        object: AI_RUN_OBJECT,
        recordId: failed.id,
        after: {
          conversationId: conversation.id,
          outcome: "failed",
          errorCode: failure.code,
          toolCallCount: toolReports.length,
        },
        correlationId: ctx.correlationId,
        source: "ai",
      })
      throw err
    }

    const usage = sumAiUsage(usageParts)
    const run = await deps.store.recordRun(
      ctx.workspaceId,
      {
        id: runId,
        conversationId: conversation.id,
        messageId: assistantMessage.id,
        providerId: final.providerId,
        model: final.model,
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        totalTokens: usage.totalTokens,
        latencyMs,
        costMicros: computeAiCostMicros(deps.pricing, final.model, usage),
        outcome: "succeeded",
        toolCallCount: toolReports.length,
        toolCalls: toolReports.map((report) => ({
          name: report.name,
          outcome: report.outcome,
          durationMs: report.durationMs,
        })),
        correlationId: ctx.correlationId,
        actorId: ctx.actorId,
      },
      ctx.actorId,
    )

    const updated =
      (await deps.store.updateConversation(
        ctx.workspaceId,
        conversation.id,
        { model: final.model, lastMessageAt: now() },
        ctx.actorId,
      )) ?? conversation

    await events.emit(
      createEvent({
        event: AiEvents.AgentCompleted,
        workspaceId: ctx.workspaceId,
        actorId: ctx.actorId,
        entityType: AI_RUN_OBJECT,
        entityId: run.id,
        after: {
          conversationId: conversation.id,
          totalTokens: usage.totalTokens,
          latencyMs,
          toolCallCount: toolReports.length,
        },
        correlationId: ctx.correlationId,
      }),
    )
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action: "run",
      object: AI_RUN_OBJECT,
      recordId: run.id,
      after: {
        conversationId: conversation.id,
        messageId: assistantMessage.id,
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        totalTokens: usage.totalTokens,
        latencyMs,
        costMicros: run.costMicros ?? null,
        outcome: "succeeded",
        toolCallCount: toolReports.length,
        tools: toolReports.map((report) => ({ name: report.name, outcome: report.outcome })),
      },
      correlationId: ctx.correlationId,
      source: "ai",
    })

    const result: AiAskResult = {
      conversation: updated,
      userMessage,
      assistantMessage,
      run,
      toolCalls: toolReports,
    }
    if (canSeeAiModel(ctx)) return result
    return {
      ...result,
      conversation: withoutModel(result.conversation),
      userMessage: withoutModel(result.userMessage),
      assistantMessage: withoutModel(result.assistantMessage),
      run: withoutModel(result.run),
    }
  }

  return {
    listConversations,
    getConversation,
    createConversation,
    renameConversation,
    deleteConversation,
    describeProvider,
    ask,
  }
}

export type AiAssistantService = ReturnType<typeof createAiAssistantService>
