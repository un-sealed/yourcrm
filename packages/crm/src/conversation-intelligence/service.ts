import { AiProviderError, emptyAiUsage, type AiProvider, type AiUsage } from "@unsealed-crm/ai"
import { AiEvents, createEvent, getEventBus } from "@unsealed-crm/events"
import {
  PermissionDeniedError,
  requirePermission,
  requireSystemAdmin,
} from "@unsealed-crm/permissions"
import { assertAiAnswered, describeAiFailure, requireAiProvider } from "../ai-assistant/failures"
import {
  AI_LEASE_SECONDS,
  isStaleAiWork,
  withAiLease,
  type AiWorkGuard,
} from "../ai-assistant/lease"
import { canSeeAiModel, withoutModel } from "../ai-assistant/service"
import {
  CALL_TRANSCRIPT_OBJECT,
  CONVERSATION_ANALYSIS_OBJECT,
  conversationPermission,
  conversationSubjectPermission,
  readableConversationSubjectTypes,
} from "./access"
import {
  boundConversationSource,
  CONVERSATION_ANALYSIS_MAX_OUTPUT_TOKENS,
  CONVERSATION_ANALYSIS_MAX_SOURCE_CHARS,
  CONVERSATION_ANALYSIS_MAX_TYPES_PER_REQUEST,
  type BoundedConversationText,
} from "./bounds"
import {
  buildConversationAnalysisMessages,
  conversationActionItemsOf,
  isEmptyConversationAnalysisOutput,
  parseConversationAnalysisOutput,
} from "./prompt"
import {
  containsConversationContent,
  containsConversationTerms,
  redactConversationContent,
  redactConversationTerms,
} from "./redaction"
import {
  callTranscriptSourceSchema,
  conversationAnalysisQuerySchema,
  ingestCallTranscriptSchema,
  proposeConversationActionItemSchema,
  requestConversationAnalysisSchema,
} from "./schemas"
import {
  callTranscriptSpeakers,
  callTranscriptTextFromSegments,
  normalizeCallTranscriptSegments,
  CALL_TRANSCRIPT_MAX_CHARS,
} from "./transcript"
import {
  CONVERSATION_ANALYSIS_TYPE_NAMES,
  type CallTranscriptRecord,
  type ConversationActionItem,
  type ConversationAnalysisDetail,
  type ConversationAnalysisListResult,
  type ConversationAnalysisRecord,
  type ConversationAnalysisRequester,
  type ConversationAnalysisSubject,
  type ConversationAnalysisType,
  type ConversationIntelligenceAuditInput,
  type ConversationIntelligenceServiceContext,
  type ConversationIntelligenceServiceDeps,
  type ConversationSource,
  type ConversationSubjectType,
} from "./types"
import type { AiActionRequestOutcome } from "../ai-governance/types"

/**
 * Conversation intelligence (spec 37-ai-conversation-intelligence, P0).
 *
 * Turns a conversation somebody else owns into structured CRM data: a
 * summary, a sentiment signal with a caveat, extracted action items and
 * the key topics. Every method calls `requirePermission()` first, then
 * resolves the conversation through its OWNING module, then works through
 * the injected ports.
 *
 * Four properties this module is built to keep. Each one has a test with
 * the same name in `service.test.ts`.
 *
 * ## 1. Permission inheritance
 *
 * An analysis is readable exactly when its subject is readable, decided
 * at READ TIME, never copied into a column. Two gates, both on every
 * path: the object gate in `access.ts` (`read` on `conversation_analysis`
 * AND on the subject's own object — `email_thread`, `call`, …), then the
 * record gate — `ConversationSourcePort.load` under the caller's context,
 * which runs the owning module's own `requirePermission()` and visibility
 * rules. A user who cannot read the thread gets 404 for its summary, and
 * the row never appears in their list.
 *
 * ## 2. No silent writes
 *
 * There is no code path in this file that mutates another module's
 * record. An extracted action item is DATA: it lives in
 * `conversation_analyses.output` and the user does what they like with
 * it. The single path from an item to a task is
 * `proposeConversationActionItem`, which calls spec 38's
 * `requestAction()` and returns a PENDING request. Nothing is created
 * until a human approves it, and the approval, the apply and the undo all
 * belong to `../ai-governance`. With no governance port wired the method
 * refuses — it never falls back to writing.
 *
 * ## 3. Bounded cost
 *
 * Conversation text is unbounded and tokens are billed. `bounds.ts` caps
 * every request at {@link CONVERSATION_ANALYSIS_MAX_SOURCE_CHARS}
 * characters (≈6 000 prompt tokens) by deterministic head-and-tail
 * truncation before a provider is reachable, the completion is capped at
 * {@link CONVERSATION_ANALYSIS_MAX_OUTPUT_TOKENS} (2 000), and a request
 * may ask for at most the four analysis types — ≈32 800 tokens for the
 * largest possible single request. Every call also passes `deps.spend`,
 * which counts it against the workspace's month and refuses it when that is
 * used up. Each row records what was actually spent — `sourceChars`,
 * `analysedChars`, `truncated`, and the provider's own reported
 * `promptTokens` / `completionTokens` / `totalTokens`.
 *
 * ## 4. PII stays put
 *
 * Audit rows and events carry METADATA ONLY — subject, analysis type, run
 * id, outcome, tokens. Never prompt text, never transcript text, never the
 * model's answer. What people read about a failure, on the row and in the
 * response, is one of our own sentences. The real reason goes to
 * `deps.logFailure`, and only after `redactConversationContent` and a check
 * that nothing of the conversation survived.
 *
 * ## Analysis is on-demand or queued, never inline in a request
 *
 * `analyzeConversation` is the explicit, user-initiated path: a person
 * pressed a button and is waiting. Everything else goes through
 * `queueConversationAnalysis`, which persists `queued` rows and hands
 * them to the BullMQ seam (`ConversationAnalysisQueuePort`, bound in the
 * composition root); the worker calls `runQueuedConversationAnalysis`
 * with the requester's inherited context. Either way a row is `running`
 * under a lease (`../ai-assistant/lease`) while somebody works on it, so an
 * analysis is paid for once and one whose process died can be told apart
 * from one that is slow. No inbound webhook, no event
 * handler and no list view ever triggers a provider call in the request
 * path. Domain code does not import BullMQ.
 *
 * ## BLOCKER — missing event constants
 *
 * Spec 37 §9 names `transcript.ready`, `insight.created` and
 * `action_item.created`. `@unsealed-crm/events` defines none of them, and this
 * agent may not edit that package (a missing constant is a blocker to
 * report, not to add). Completed analyses therefore emit the existing
 * `AiEvents.AgentCompleted` with `entityType: "conversation_analysis"` —
 * true, already consumed by AI usage tooling, and not a second vocabulary.
 * Adding the three constants is a change to this file alone.
 */

/* -------------------------------- errors -------------------------------- */

export class ConversationAnalysisNotFoundError extends Error {
  readonly code = "NOT_FOUND"
  constructor(id: string) {
    super(`conversation analysis ${id} not found`)
    this.name = "ConversationAnalysisNotFoundError"
  }
}

/**
 * The conversation does not exist, or the caller may not read it. ONE
 * error for both on purpose — see the header of `sources.ts`.
 */
export class ConversationSubjectNotFoundError extends Error {
  readonly code = "NOT_FOUND"
  constructor(subjectType: string, subjectId: string) {
    super(`${subjectType} ${subjectId} not found`)
    this.name = "ConversationSubjectNotFoundError"
  }
}

/** No source adapter registered for this subject type in this deployment. */
export class ConversationSourceUnavailableError extends Error {
  readonly code = "CONVERSATION_SOURCE_UNAVAILABLE"
  constructor(subjectType: string) {
    super(`no conversation source is configured for ${subjectType}`)
    this.name = "ConversationSourceUnavailableError"
  }
}

/** The conversation has no text yet (e.g. a call awaiting its transcript). */
export class ConversationSourceEmptyError extends Error {
  readonly code = "CONVERSATION_SOURCE_EMPTY"
  constructor(subjectType: string, subjectId: string) {
    super(`${subjectType} ${subjectId} has no conversation text to analyse yet`)
    this.name = "ConversationSourceEmptyError"
  }
}

export class ConversationAnalysisQueueUnavailableError extends Error {
  readonly code = "CONVERSATION_QUEUE_UNAVAILABLE"
  constructor() {
    super("no background queue is configured, so analyses cannot be queued")
    this.name = "ConversationAnalysisQueueUnavailableError"
  }
}

export class ConversationGovernanceUnavailableError extends Error {
  readonly code = "CONVERSATION_GOVERNANCE_UNAVAILABLE"
  constructor() {
    super("no AI approval queue is configured, so an action item cannot be proposed")
    this.name = "ConversationGovernanceUnavailableError"
  }
}

export class ConversationActionItemNotFoundError extends Error {
  readonly code = "NOT_FOUND"
  constructor(index: number) {
    super(`this analysis has no action item at index ${String(index)}`)
    this.name = "ConversationActionItemNotFoundError"
  }
}

/** Returning the stored transcript would answer with another conversation. */
export class CallTranscriptTakenError extends Error {
  readonly code = "CONFLICT"
  constructor() {
    super("This transcript was already added to another conversation.")
    this.name = "CallTranscriptTakenError"
  }
}

/**
 * An analysis that did not work out. `message` is for whoever asked;
 * `detail` is for the log and system admins, redacted of source text.
 */
export class ConversationAnalysisFailedError extends Error {
  readonly code: string
  readonly detail: string | null
  constructor(code: string, message: string, detail: string | null = null) {
    super(message)
    this.name = "ConversationAnalysisFailedError"
    this.code = code
    this.detail = detail
  }
}

/* ------------------------------- helpers -------------------------------- */

const DEFAULT_TRANSCRIPT_LIST_LIMIT = 20

/** The object type a proposed action item would create. */
export const CONVERSATION_ACTION_ITEM_OBJECT_TYPE = "task"

/** The model hit `maxOutputTokens` before finishing. See `runOne`. */
export const CONVERSATION_RESPONSE_TRUNCATED_CODE = "AI_PROVIDER_RESPONSE_TRUNCATED"

/** Identifies this module as the proposer in the spec 38 approval queue. */
export const CONVERSATION_INTELLIGENCE_AGENT_ID = "conversation-intelligence"

/** True for `null`/`undefined`/blank, which every optional field treats alike. */
function blank(value: string | null | undefined): boolean {
  return value === null || value === undefined || value.trim() === ""
}

/**
 * The audit/event payload for an analysis. METADATA ONLY — deliberately
 * constructed field by field rather than spread from the row, so a column
 * added later (an `output` cache, a snippet) cannot leak into the audit
 * trail by accident. Property 4.
 */
export function conversationAnalysisAuditPayload(
  analysis: ConversationAnalysisRecord,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    analysisId: analysis.id,
    subjectType: analysis.subjectType,
    subjectId: analysis.subjectId,
    analysisType: analysis.analysisType,
    status: analysis.status,
    runId: analysis.runId ?? null,
    promptTokens: analysis.promptTokens ?? 0,
    completionTokens: analysis.completionTokens ?? 0,
    totalTokens: analysis.totalTokens ?? 0,
    sourceChars: analysis.sourceChars ?? 0,
    analysedChars: analysis.analysedChars ?? 0,
    truncated: analysis.truncated ?? false,
    ...extra,
  }
}

function subjectTypeOf(analysis: ConversationAnalysisRecord): ConversationSubjectType {
  // Stored values are validated on the way in (zod at the boundary, the
  // repository allowlist and a CHECK constraint at the table), so this is
  // a narrowing, not a trust decision.
  return analysis.subjectType as ConversationSubjectType
}

function analysisTypeOf(analysis: ConversationAnalysisRecord): ConversationAnalysisType {
  return analysis.analysisType as ConversationAnalysisType
}

/** The subject block the detail view renders, with its cost facts. */
function describeSubject(
  source: ConversationSource,
  bounded: BoundedConversationText,
): ConversationAnalysisSubject {
  return {
    subjectType: source.subjectType,
    subjectId: source.subjectId,
    title: source.title,
    participants: source.participants,
    occurredAt: source.occurredAt,
    turns: source.turns,
    sourceChars: bounded.sourceChars,
    analysedChars: bounded.analysedChars,
    truncated: bounded.truncated,
  }
}

/**
 * A failure detail with every trace of the conversation taken out. An
 * endpoint may quote the prompt in its answer, and the prompt is the
 * conversation. Redacted against every form it could be quoted in — the
 * prompt we sent, the bare turns and the speaker-prefixed rendering — then
 * checked, and dropped entirely when anything survived.
 */
function withoutConversation(
  detail: string | null,
  source: ConversationSource,
  bounded: BoundedConversationText,
): string | null {
  if (detail === null) return null
  const rawTurns = source.turns.map((turn) => turn.text).join("\n")
  const prefixedTurns = source.turns.map((turn) => `${turn.speaker}: ${turn.text}`).join("\n")
  // Names are under the quotation window and need the exact-term rule.
  const terms = [...source.participants, ...source.turns.map((turn) => turn.speaker), source.title]
  const redacted = redactConversationTerms(
    redactConversationContent(detail, bounded.text, rawTurns, prefixedTurns, source.title),
    terms,
  )
  const leaked =
    containsConversationContent(redacted, bounded.text, rawTurns, prefixedTurns) ||
    containsConversationTerms(redacted, terms)
  return leaked ? "(withheld: it quoted the conversation)" : redacted
}

/* ------------------------------- service -------------------------------- */

export function createConversationIntelligenceService(deps: ConversationIntelligenceServiceDeps) {
  const events = deps.events ?? getEventBus()
  const now = deps.now ?? (() => new Date())
  const newId = deps.newId ?? (() => crypto.randomUUID())
  const maxSourceChars = deps.maxSourceChars ?? CONVERSATION_ANALYSIS_MAX_SOURCE_CHARS
  const maxOutputTokens = deps.maxOutputTokens ?? CONVERSATION_ANALYSIS_MAX_OUTPUT_TOKENS
  const maxTypesPerRequest = deps.maxTypesPerRequest ?? CONVERSATION_ANALYSIS_MAX_TYPES_PER_REQUEST

  /**
   * Both gates for one subject, in order: object first (so a caller with
   * no access to calls at all gets 403, not 404), then record.
   *
   * Returns the conversation, or throws. This is the ONLY way any method
   * here obtains conversation text — there is no path that accepts text
   * from a caller and no path that reads a source without it.
   */
  async function loadSubject(
    ctx: ConversationIntelligenceServiceContext,
    subjectType: ConversationSubjectType,
    subjectId: string,
  ): Promise<ConversationSource> {
    requirePermission(conversationSubjectPermission(ctx, subjectType))
    const source = deps.sources.get(subjectType)
    if (!source) throw new ConversationSourceUnavailableError(subjectType)
    const loaded = await source.load(ctx, subjectId)
    if (!loaded) throw new ConversationSubjectNotFoundError(subjectType, subjectId)
    return loaded
  }

  /** An analysis row plus a re-resolved, still-visible subject. */
  async function loadVisibleAnalysis(
    ctx: ConversationIntelligenceServiceContext,
    id: string,
  ): Promise<{ analysis: ConversationAnalysisRecord; source: ConversationSource }> {
    const analysis = await deps.store.findAnalysis(ctx.workspaceId, id)
    if (!analysis) throw new ConversationAnalysisNotFoundError(id)
    const subjectType = subjectTypeOf(analysis)
    let source: ConversationSource
    try {
      source = await loadSubject(ctx, subjectType, analysis.subjectId)
    } catch (err) {
      // Property 1. A caller who may not read the conversation may not
      // learn that an analysis of it exists either, so a record-level
      // refusal becomes "no such analysis" rather than "forbidden on a
      // row I just told you about".
      if (err instanceof ConversationSubjectNotFoundError) {
        throw new ConversationAnalysisNotFoundError(id)
      }
      throw err
    }
    return { analysis, source }
  }

  /*
   * Which model and provider ran an analysis is installation configuration:
   * only a system admin sees it (`canSeeAiModel`) or overrides it. These
   * redact the PUBLIC return paths; the stored row keeps the real model. The
   * audit trail and events name the run instead.
   */
  function visibleAnalysis(
    ctx: ConversationIntelligenceServiceContext,
    analysis: ConversationAnalysisRecord,
  ): ConversationAnalysisRecord {
    return canSeeAiModel(ctx) ? analysis : withoutModel(analysis)
  }

  function visibleList(
    ctx: ConversationIntelligenceServiceContext,
    result: ConversationAnalysisListResult,
  ): ConversationAnalysisListResult {
    return canSeeAiModel(ctx)
      ? result
      : { ...result, data: result.data.map((row) => withoutModel(row)) }
  }

  /** Overriding the model is a system-admin act; omitting it is not. */
  function assertMayChooseModel(
    ctx: ConversationIntelligenceServiceContext,
    model: string | null | undefined,
  ): void {
    if (model == null) return
    requireSystemAdmin({ actorId: ctx.actorId, systemRole: ctx.systemRole ?? null })
  }

  async function audit(
    ctx: ConversationIntelligenceServiceContext,
    action: string,
    object: string,
    recordId: string,
    after: Record<string, unknown>,
    source: ConversationIntelligenceAuditInput["source"] = "ai",
  ): Promise<void> {
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action,
      object,
      recordId,
      after,
      correlationId: ctx.correlationId,
      source,
    })
  }

  /* ------------------------------- reads ------------------------------- */

  /**
   * List analyses.
   *
   * Two-stage filtering, both stages required:
   *  1. the store is given the subject types the caller may read — an
   *     unreadable channel's rows never leave the database;
   *  2. the surviving rows are grouped by subject type and passed through
   *     the owning module's `filterReadable`, one call per type, so a row
   *     whose conversation is hidden at RECORD level is dropped too.
   *
   * Stage 2 can shorten a page. That is the deliberate trade: `nextCursor`
   * still comes from the store so paging terminates correctly, and a
   * hidden analysis is never returned. Uniform page length is not worth a
   * leak.
   */
  async function listAnalyses(
    ctx: ConversationIntelligenceServiceContext,
    rawQuery: unknown,
  ): Promise<ConversationAnalysisListResult> {
    requirePermission(conversationPermission(ctx, "read"))
    const query = conversationAnalysisQuerySchema.parse(rawQuery ?? {})
    const subjectTypes = readableConversationSubjectTypes(ctx, deps.sources, query.subjectType)
    if (subjectTypes.length === 0) {
      return { data: [], pagination: { nextCursor: null, limit: query.limit } }
    }
    const page = await deps.store.listAnalyses(ctx.workspaceId, query, subjectTypes)

    const visibleBySubjectType = new Map<ConversationSubjectType, Set<string>>()
    for (const subjectType of subjectTypes) {
      const ids = [
        ...new Set(
          page.data.filter((row) => row.subjectType === subjectType).map((row) => row.subjectId),
        ),
      ]
      if (ids.length === 0) continue
      const source = deps.sources.get(subjectType)
      const readable = source === null ? [] : await source.filterReadable(ctx, ids)
      visibleBySubjectType.set(subjectType, new Set(readable))
    }

    return visibleList(ctx, {
      data: page.data.filter(
        (row) => visibleBySubjectType.get(subjectTypeOf(row))?.has(row.subjectId) ?? false,
      ),
      pagination: page.pagination,
    })
  }

  async function getAnalysis(
    ctx: ConversationIntelligenceServiceContext,
    id: string,
  ): Promise<ConversationAnalysisDetail> {
    requirePermission(conversationPermission(ctx, "read"))
    const { analysis, source } = await loadVisibleAnalysis(ctx, id)
    const bounded = boundConversationSource(source, maxSourceChars)
    return { analysis: visibleAnalysis(ctx, analysis), subject: describeSubject(source, bounded) }
  }

  /** Every analysis of one conversation, for the conversation's own view. */
  async function listAnalysesForSubject(
    ctx: ConversationIntelligenceServiceContext,
    subjectType: ConversationSubjectType,
    subjectId: string,
  ): Promise<ConversationAnalysisListResult> {
    requirePermission(conversationPermission(ctx, "read"))
    // Full subject resolution, not just the object gate: this is a read of
    // one conversation's derived data.
    await loadSubject(ctx, subjectType, subjectId)
    return visibleList(
      ctx,
      await deps.store.listAnalyses(ctx.workspaceId, { subjectType, subjectId }, [subjectType]),
    )
  }

  async function listTranscripts(
    ctx: ConversationIntelligenceServiceContext,
    subjectType: ConversationSubjectType,
    subjectId: string,
  ): Promise<CallTranscriptRecord[]> {
    requirePermission(conversationPermission(ctx, "read", CALL_TRANSCRIPT_OBJECT))
    await loadSubject(ctx, subjectType, subjectId)
    return deps.store.listTranscripts(
      ctx.workspaceId,
      subjectType,
      subjectId,
      DEFAULT_TRANSCRIPT_LIST_LIMIT,
    )
  }

  /** Non-secret description of the configured provider and its limits. */
  function describeStatus(ctx: ConversationIntelligenceServiceContext) {
    requirePermission(conversationPermission(ctx, "read"))
    const visible = canSeeAiModel(ctx) ? deps.provider : null
    return {
      configured: deps.provider !== null,
      providerId: visible?.id ?? null,
      model: visible?.defaultModel ?? null,
      maxSourceChars,
      maxOutputTokens,
      analysisTypes: [...CONVERSATION_ANALYSIS_TYPE_NAMES],
      subjectTypes: readableConversationSubjectTypes(ctx, deps.sources),
      queued: deps.queue !== undefined,
    }
  }

  /* ------------------------------ analysis ----------------------------- */

  /**
   * Run one analysis this process has claimed against an already-bounded
   * conversation, and close its row. The only place in the module that calls
   * the provider. Throws `ConversationAnalysisFailedError` when it failed.
   */
  async function runOne(
    ctx: ConversationIntelligenceServiceContext,
    provider: AiProvider,
    analysis: ConversationAnalysisRecord,
    source: ConversationSource,
    bounded: BoundedConversationText,
  ): Promise<ConversationAnalysisRecord> {
    const analysisType = analysisTypeOf(analysis)
    const messages = buildConversationAnalysisMessages({ analysisType, source, bounded })
    const model = typeof analysis.model === "string" ? analysis.model : null
    const startedAt = now()
    const spent = { usage: emptyAiUsage(), latencyMs: 0 }

    let updated: ConversationAnalysisRecord | null
    try {
      const completion = await withAiLease(
        async () =>
          (await deps.store.updateAnalysis(ctx.workspaceId, analysis.id, "running", {
            leaseSeconds: AI_LEASE_SECONDS,
          })) !== null,
        (lost) =>
          deps.spend.spend(ctx, () =>
            provider.complete(messages, {
              ...(model === null ? {} : { model }),
              maxOutputTokens,
              ...(ctx.correlationId === undefined ? {} : { correlationId: ctx.correlationId }),
              signal: ctx.signal === undefined ? lost : AbortSignal.any([lost, ctx.signal]),
            }),
          ),
      )
      spent.usage = completion.usage
      spent.latencyMs = completion.latencyMs
      const output = parseConversationAnalysisOutput(analysisType, completion.text)
      /**
       * An answer cut off by `maxOutputTokens` parses into the same empty
       * shape as an honest "nothing found" — and a confidently empty
       * action-item list is worse than a visible failure, because a user
       * acts on it. A REAL provider run found exactly this (a reasoning
       * model spent the whole output budget and was cut mid-JSON), so the
       * two cases are separated here: the truncation is always recorded,
       * and an empty truncated answer is a FAILURE, not a finding.
       */
      const cutOff = completion.finishReason === "length"
      if (cutOff && isEmptyConversationAnalysisOutput(output)) {
        throw new ConversationAnalysisFailedError(
          CONVERSATION_RESPONSE_TRUNCATED_CODE,
          "Wax ran out of room before it finished, so there is no result. Please try again.",
          "the model spent its whole output budget before it finished answering",
        )
      }
      assertAiAnswered(completion)
      updated = await deps.store.updateAnalysis(
        ctx.workspaceId,
        analysis.id,
        "running",
        {
          status: "succeeded",
          providerId: completion.providerId,
          model: completion.model,
          output,
          ...accountingOf(spent),
          analysedAt: startedAt,
          errorCode: cutOff ? CONVERSATION_RESPONSE_TRUNCATED_CODE : null,
          errorMessage: null,
        },
        ctx.actorId,
      )
    } catch (err) {
      // Given up on after it was sent: the allowance was charged for it.
      if (err instanceof AiProviderError && err.usage) spent.usage = err.usage
      const failure =
        err instanceof ConversationAnalysisFailedError
          ? { code: err.code, message: err.message, detail: err.detail, status: null }
          : describeAiFailure(err, {
              code: "CONVERSATION_ANALYSIS_FAILED",
              message: "Something went wrong, so there is no result. Please try again.",
            })
      const detail = withoutConversation(failure.detail, source, bounded)
      deps.logFailure({
        ...failure,
        detail,
        work: "analysis",
        workspaceId: ctx.workspaceId,
        actorId: ctx.actorId,
        requestId: ctx.correlationId ?? null,
        runId: analysis.id,
      })
      await failAnalysis(ctx, analysis, "running", failure, { ...spent, startedAt })
      throw new ConversationAnalysisFailedError(failure.code, failure.message, detail)
    }
    // Closed by somebody else while the answer was on its way.
    if (!updated) return currentAnalysis(analysis)

    await events.emit(
      createEvent({
        // BLOCKER: no `insight.created` constant exists — see the header.
        event: AiEvents.AgentCompleted,
        workspaceId: ctx.workspaceId,
        actorId: ctx.actorId,
        actorType: "ai",
        entityType: CONVERSATION_ANALYSIS_OBJECT,
        entityId: updated.id,
        after: conversationAnalysisAuditPayload(updated),
        ...(ctx.correlationId === undefined ? {} : { correlationId: ctx.correlationId }),
      }),
    )
    await audit(ctx, "analyze", CONVERSATION_ANALYSIS_OBJECT, updated.id, {
      ...conversationAnalysisAuditPayload(updated),
      latencyMs: spent.latencyMs,
      outcome: "succeeded",
    })
    return updated
  }

  function accountingOf(spent: { usage: AiUsage; latencyMs: number }) {
    return {
      promptTokens: spent.usage.promptTokens,
      completionTokens: spent.usage.completionTokens,
      totalTokens: spent.usage.totalTokens,
      latencyMs: spent.latencyMs,
    }
  }

  async function currentAnalysis(
    analysis: ConversationAnalysisRecord,
  ): Promise<ConversationAnalysisRecord> {
    return (await deps.store.findAnalysis(analysis.workspaceId, analysis.id)) ?? analysis
  }

  /** Close a row as failed, unless somebody else already closed it. */
  async function failAnalysis(
    ctx: ConversationIntelligenceServiceContext,
    analysis: ConversationAnalysisRecord,
    when: AiWorkGuard,
    failure: { code: string; message: string },
    spent?: { usage: AiUsage; latencyMs: number; startedAt: Date },
  ): Promise<ConversationAnalysisRecord> {
    const failed = await deps.store.updateAnalysis(
      ctx.workspaceId,
      analysis.id,
      when,
      {
        status: "failed",
        ...(spent === undefined ? {} : accountingOf(spent)),
        analysedAt: spent?.startedAt ?? now(),
        errorCode: failure.code,
        errorMessage: failure.message,
      },
      ctx.actorId,
    )
    if (!failed) return currentAnalysis(analysis)
    // Metadata only: the code, never the text.
    await audit(ctx, "analyze", CONVERSATION_ANALYSIS_OBJECT, analysis.id, {
      ...conversationAnalysisAuditPayload(failed),
      outcome: "failed",
      errorCode: failure.code,
    })
    return failed
  }

  /** Create the row for one type. Shared by both entry points. */
  async function createRow(
    ctx: ConversationIntelligenceServiceContext,
    source: ConversationSource,
    bounded: BoundedConversationText,
    analysisType: ConversationAnalysisType,
    model: string | null | undefined,
    start: { status: "queued" } | { status: "running"; leaseSeconds: number },
  ): Promise<ConversationAnalysisRecord> {
    return deps.store.createAnalysis(
      ctx.workspaceId,
      {
        subjectType: source.subjectType,
        subjectId: source.subjectId,
        analysisType,
        ...start,
        model: model ?? null,
        runId: newId(),
        requestedBy: ctx.actorId,
        correlationId: ctx.correlationId ?? null,
        sourceChars: bounded.sourceChars,
        analysedChars: bounded.analysedChars,
        truncated: bounded.truncated,
      },
      ctx.actorId,
    )
  }

  /**
   * Resolve + bound one conversation for a request that names it.
   * Refuses an empty conversation before a single token is spent.
   */
  async function prepare(
    ctx: ConversationIntelligenceServiceContext,
    subjectType: ConversationSubjectType,
    subjectId: string,
  ): Promise<{ source: ConversationSource; bounded: BoundedConversationText }> {
    const source = await loadSubject(ctx, subjectType, subjectId)
    const bounded = boundConversationSource(source, maxSourceChars)
    if (bounded.text.trim() === "") {
      throw new ConversationSourceEmptyError(subjectType, subjectId)
    }
    return { source, bounded }
  }

  /**
   * The on-demand path: a person pressed "analyse" and is waiting.
   * One provider call per requested type, each independently bounded, so
   * the cost of this call is `types.length × the cap` and no more.
   */
  async function analyzeConversation(
    ctx: ConversationIntelligenceServiceContext,
    rawInput: unknown,
  ): Promise<ConversationAnalysisRecord[]> {
    requirePermission(conversationPermission(ctx, "read"))
    const input = requestConversationAnalysisSchema.parse(rawInput)
    assertMayChooseModel(ctx, input.model)
    const provider = requireAiProvider(deps.provider)
    const types = input.types.slice(0, maxTypesPerRequest)
    const { source, bounded } = await prepare(ctx, input.subjectType, input.subjectId)
    // Once per request, before there is a row to fail.
    await deps.spend.admit(ctx)

    const out: ConversationAnalysisRecord[] = []
    for (const analysisType of types) {
      const row = await createRow(ctx, source, bounded, analysisType, input.model, {
        status: "running",
        leaseSeconds: AI_LEASE_SECONDS,
      })
      out.push(visibleAnalysis(ctx, await runOne(ctx, provider, row, source, bounded)))
    }
    return out
  }

  /**
   * The queued path. Persists `queued` rows and hands them to the BullMQ
   * seam; nothing is sent to a provider inside this call. The job carries
   * ids and the requester, never text — the worker re-resolves the
   * conversation under the requester's inherited context, so a job that
   * outlives somebody's access to a thread does nothing.
   */
  async function queueConversationAnalysis(
    ctx: ConversationIntelligenceServiceContext,
    rawInput: unknown,
  ): Promise<ConversationAnalysisRecord[]> {
    requirePermission(conversationPermission(ctx, "read"))
    const input = requestConversationAnalysisSchema.parse(rawInput)
    assertMayChooseModel(ctx, input.model)
    requireAiProvider(deps.provider)
    const queue = deps.queue
    if (!queue) throw new ConversationAnalysisQueueUnavailableError()
    const types = input.types.slice(0, maxTypesPerRequest)
    const { source, bounded } = await prepare(ctx, input.subjectType, input.subjectId)
    await deps.spend.admit(ctx)

    const out: ConversationAnalysisRecord[] = []
    for (const analysisType of types) {
      const row = await createRow(ctx, source, bounded, analysisType, input.model, {
        status: "queued",
      })
      try {
        await queue.enqueueConversationAnalysis({
          workspaceId: ctx.workspaceId,
          analysisId: row.id,
          subjectType: source.subjectType,
          subjectId: source.subjectId,
          analysisType,
          actorId: ctx.actorId,
          correlationId: ctx.correlationId ?? null,
        })
      } catch (err) {
        // Nothing would ever start it, so the row must not say `queued`.
        const failure = describeAiFailure(err, {
          code: "CONVERSATION_ANALYSIS_NOT_QUEUED",
          message: "This analysis could not be started. Please try again.",
        })
        deps.logFailure({
          ...failure,
          work: "analysis",
          workspaceId: ctx.workspaceId,
          actorId: ctx.actorId,
          requestId: ctx.correlationId ?? null,
          runId: row.id,
        })
        await failAnalysis(ctx, row, "queued", failure)
        throw new ConversationAnalysisFailedError(failure.code, failure.message, failure.detail)
      }
      await audit(ctx, "queue", CONVERSATION_ANALYSIS_OBJECT, row.id, {
        ...conversationAnalysisAuditPayload(row),
        outcome: "queued",
      })
      out.push(visibleAnalysis(ctx, row))
    }
    return out
  }

  /**
   * What the worker calls, with the REQUESTER's inherited context. Every gate
   * runs again here — the queue is a transport, not a permission bypass — and
   * it is safe to call again at any time:
   *
   *  - `queued`: starts it, unless another worker is faster;
   *  - `running` with a live lease: somebody is on it, so nothing happens;
   *  - `running` with a lease that passed: that process died. The row is
   *    closed as failed (`CONVERSATION_ANALYSIS_INTERRUPTED`), not repeated,
   *    because its provider call was paid for;
   *  - finished: returned untouched.
   *
   * An analysis that fails is a result, not an error: the row says why and
   * this returns it. It throws only when the row does not exist, belongs to
   * another requester, or the database fails.
   */
  async function runQueuedConversationAnalysis(
    requester: ConversationAnalysisRequester,
    analysisId: string,
  ): Promise<ConversationAnalysisRecord> {
    const ctx = { ...requester, role: requester.role ?? undefined }
    const analysis = await deps.store.findAnalysis(ctx.workspaceId, analysisId)
    if (!analysis || analysis.requestedBy !== ctx.actorId) {
      throw new ConversationAnalysisNotFoundError(analysisId)
    }
    if (analysis.status === "running") {
      return failAnalysis(ctx, analysis, "abandoned", {
        code: "CONVERSATION_ANALYSIS_INTERRUPTED",
        message: "This analysis was cut off before it finished. Please start it again.",
      })
    }
    if (analysis.status !== "queued") return analysis
    if (isStaleAiWork(analysis.createdAt, now())) {
      return failAnalysis(ctx, analysis, "queued", {
        code: "CONVERSATION_ANALYSIS_EXPIRED",
        message: "This analysis waited more than a day to start. Please start it again.",
      })
    }

    const notAvailable = {
      code: "CONVERSATION_NOT_AVAILABLE",
      message: "You can no longer open the conversation this was about.",
    }
    if (requester.role === null) return failAnalysis(ctx, analysis, "queued", notAvailable)

    let prepared: { source: ConversationSource; bounded: BoundedConversationText }
    let provider: AiProvider
    try {
      requirePermission(conversationPermission(ctx, "read"))
      provider = requireAiProvider(deps.provider)
      prepared = await prepare(ctx, subjectTypeOf(analysis), analysis.subjectId)
    } catch (err) {
      const gone =
        err instanceof PermissionDeniedError ||
        err instanceof ConversationSubjectNotFoundError ||
        err instanceof ConversationSourceUnavailableError
      if (gone) return failAnalysis(ctx, analysis, "queued", notAvailable)
      if (err instanceof ConversationSourceEmptyError || err instanceof AiProviderError) {
        return failAnalysis(ctx, analysis, "queued", err)
      }
      // A fault of ours, and the row is still queued: retry the job.
      throw err
    }

    const claimed = await deps.store.updateAnalysis(ctx.workspaceId, analysis.id, "queued", {
      status: "running",
      leaseSeconds: AI_LEASE_SECONDS,
    })
    if (!claimed) return currentAnalysis(analysis)
    try {
      return await runOne(ctx, provider, claimed, prepared.source, prepared.bounded)
    } catch (err) {
      if (err instanceof ConversationAnalysisFailedError) return currentAnalysis(claimed)
      throw err
    }
  }

  /* ------------------------------ transcripts --------------------------- */

  /**
   * THE SPEECH-TO-TEXT SEAM (see `transcript.ts`). A transcript arrives as
   * text — from a notetaker/STT payload or a human paste — and is stored
   * against a conversation the caller can already read.
   *
   * Idempotent on `externalId`: a re-delivered webhook returns the
   * existing row instead of creating a duplicate, also when both
   * deliveries arrive at the same moment.
   */
  async function ingestCallTranscript(
    ctx: ConversationIntelligenceServiceContext,
    rawInput: unknown,
  ): Promise<{ transcript: CallTranscriptRecord; created: boolean }> {
    requirePermission(conversationPermission(ctx, "create", CALL_TRANSCRIPT_OBJECT))
    const input = ingestCallTranscriptSchema.parse(rawInput)
    // Reading the conversation is required to attach a transcript to it:
    // a transcript is never a way to write into a thread you cannot see.
    await loadSubject(ctx, input.subjectType, input.subjectId)

    const findDelivered = async () => {
      if (blank(input.externalId)) return null
      const existing = await deps.store.findTranscriptByExternalId(
        ctx.workspaceId,
        input.externalId as string,
      )
      // External ids are unique per workspace, not per conversation.
      const elsewhere =
        existing !== null &&
        (existing.subjectType !== input.subjectType || existing.subjectId !== input.subjectId)
      if (elsewhere) throw new CallTranscriptTakenError()
      return existing
    }
    const delivered = await findDelivered()
    if (delivered) return { transcript: delivered, created: false }

    const segments = normalizeCallTranscriptSegments(input.segments ?? [])
    const body = (
      blank(input.text) ? callTranscriptTextFromSegments(segments) : (input.text as string)
    ).slice(0, CALL_TRANSCRIPT_MAX_CHARS)

    const transcript = await deps.store.createTranscript(
      ctx.workspaceId,
      {
        subjectType: input.subjectType,
        subjectId: input.subjectId,
        source: callTranscriptSourceSchema.parse(input.source),
        providerId: input.providerId ?? null,
        externalId: input.externalId ?? null,
        language: input.language ?? null,
        text: body,
        segments: segments.length > 0 ? segments : null,
        durationMs: input.durationMs ?? null,
        speakerCount: callTranscriptSpeakers(segments).length,
        charCount: body.length,
      },
      ctx.actorId,
    )
    if (!transcript) {
      const other = await findDelivered()
      if (!other) throw new Error("call_transcript: the insert was refused, but no row has its id")
      return { transcript: other, created: false }
    }

    // Metadata only — never the transcript, not even a snippet.
    await audit(
      ctx,
      "ingest",
      CALL_TRANSCRIPT_OBJECT,
      transcript.id,
      {
        transcriptId: transcript.id,
        subjectType: input.subjectType,
        subjectId: input.subjectId,
        source: input.source,
        providerId: input.providerId ?? null,
        externalId: input.externalId ?? null,
        language: input.language ?? null,
        charCount: body.length,
        segmentCount: segments.length,
        speakerCount: callTranscriptSpeakers(segments).length,
      },
      input.source === "manual" ? "user" : "integration",
    )
    return { transcript, created: true }
  }

  /* ------------------------------- proposals ---------------------------- */

  /**
   * Propose ONE extracted action item as a task — property 2.
   *
   * This is the entire path from an AI-extracted item to a CRM record, and
   * it does not write one. It hands the proposal to spec 38's
   * `requestAction()`, which resolves the requester's LIVE role, applies
   * the workspace's AI policy, and (under the default `require_approval`
   * mode) parks it as `pending` for a human. The task is created by the
   * governance module's applier when somebody approves, through the Tasks
   * module's own service — never from here.
   *
   * The proposal's `after` block carries the item's title, because a
   * reviewer cannot approve a change they cannot see. THIS MODULE'S audit
   * row carries only the index — the reviewable copy lives in the
   * governance request, whose whole purpose is to be read by a human.
   */
  async function proposeConversationActionItem(
    ctx: ConversationIntelligenceServiceContext,
    analysisId: string,
    rawInput: unknown,
  ): Promise<AiActionRequestOutcome> {
    requirePermission(conversationPermission(ctx, "read"))
    const input = proposeConversationActionItemSchema.parse(rawInput)
    const governance = deps.governance
    if (!governance) throw new ConversationGovernanceUnavailableError()

    const { analysis } = await loadVisibleAnalysis(ctx, analysisId)
    const items = conversationActionItemsOf(analysis.output)
    const item: ConversationActionItem | undefined = items[input.itemIndex]
    if (!item) throw new ConversationActionItemNotFoundError(input.itemIndex)

    const outcome = await governance.requestAction(
      { ...ctx, actorType: "agent", agentId: CONVERSATION_INTELLIGENCE_AGENT_ID },
      {
        objectType: CONVERSATION_ACTION_ITEM_OBJECT_TYPE,
        action: "create",
        after: {
          title: item.title,
          assigneeId: input.assigneeId ?? null,
          dueDate: input.dueDate ?? item.dueDate,
          sourceSubjectType: analysis.subjectType,
          sourceSubjectId: analysis.subjectId,
          sourceAnalysisId: analysis.id,
        },
        rationale: `Extracted from the ${String(analysis.analysisType)} of ${String(analysis.subjectType)} ${String(analysis.subjectId)}. Nothing is created until this is approved.`,
        model: analysis.model ?? null,
        runId: analysis.runId ?? null,
        agentId: CONVERSATION_INTELLIGENCE_AGENT_ID,
      },
    )

    await audit(ctx, "propose_action_item", CONVERSATION_ANALYSIS_OBJECT, analysis.id, {
      ...conversationAnalysisAuditPayload(analysis),
      // The index, not the title: the reviewable copy is the governance
      // request. Property 4.
      itemIndex: input.itemIndex,
      itemCount: items.length,
      requestId: outcome.request.id,
      requestStatus: outcome.request.status,
      policyMode: outcome.mode,
      applied: outcome.applied,
    })
    return canSeeAiModel(ctx) ? outcome : { ...outcome, request: withoutModel(outcome.request) }
  }

  /** The extracted items of one analysis, as data. Never a write. */
  async function listActionItems(
    ctx: ConversationIntelligenceServiceContext,
    analysisId: string,
  ): Promise<ConversationActionItem[]> {
    requirePermission(conversationPermission(ctx, "read"))
    const { analysis } = await loadVisibleAnalysis(ctx, analysisId)
    return conversationActionItemsOf(analysis.output)
  }

  return {
    listAnalyses,
    getAnalysis,
    listAnalysesForSubject,
    listTranscripts,
    listActionItems,
    describeStatus,
    analyzeConversation,
    queueConversationAnalysis,
    runQueuedConversationAnalysis,
    ingestCallTranscript,
    proposeConversationActionItem,
  }
}

export type ConversationIntelligenceService = ReturnType<
  typeof createConversationIntelligenceService
>
