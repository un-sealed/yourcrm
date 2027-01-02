"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  Select,
  TextField,
  cn,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch, apiFetchRaw, problemOf, type Problem } from "@/lib/api-client"
import { useWorkspaceAccess } from "@/lib/use-me"
import { Card, CardHeader, Icon, Monogram, PAGE_ICONS, PageHeader } from "@/components/page"
import { WaxNotice, WaxProblem } from "@/components/wax-notice"
import { AnalysisRowsSkeleton, DetailSkeleton } from "./_components/skeletons"
import {
  actionItemsOf,
  analysisFailure,
  analysisStatusLabel,
  analysisStatusTone,
  analysisTypeLabel,
  describeAnalysisAttribution,
  describeAnalysisBounds,
  describeAnalysisRow,
  formatConversationTimestamp,
  highlightsOf,
  isUnfinished,
  sentimentOf,
  sentimentTone,
  subjectTypeLabel,
  summaryTextOf,
  topicsOf,
  CONVERSATION_ANALYSIS_TYPES,
  type ConversationAnalysis,
  type ConversationAnalysisDetail,
  type ConversationAnalysesResponse,
  type ConversationAnalysisType,
  type ConversationIntelligenceStatus,
  type ConversationProposalResponse,
} from "./types"

/**
 * Conversation intelligence (spec 37, P0).
 *
 * Three things on one page: what has been analysed, what one analysis
 * says, and the conversation it says it about. The third is not
 * decoration — an AI reading of a private conversation is only reviewable
 * next to the conversation, and the page shows exactly how much of it the
 * model actually saw.
 *
 * Two product promises are enforced here rather than left to the copy:
 *
 *  - **Nothing is created behind your back.** Extracted action items
 *    render as a list with a "Propose as task" button. Pressing it opens
 *    an approval request; the task appears only after somebody approves
 *    it in the AI approval queue. The button says so.
 *  - **Sentiment always shows its caveat.** It is stored on the row and
 *    rendered every time, not hidden behind a tooltip.
 */

const SUBJECT_TYPE_OPTIONS = [
  { value: "email_thread", label: "Email thread" },
  { value: "call", label: "Call" },
  { value: "whatsapp_conversation", label: "WhatsApp conversation" },
]

const STATUS_OPTIONS = [
  { value: "", label: "Any status" },
  { value: "succeeded", label: "Ready" },
  { value: "running", label: "Running" },
  { value: "queued", label: "Waiting to run" },
  { value: "failed", label: "Failed" },
]

const TYPE_FILTER_OPTIONS = [
  { value: "", label: "Every kind" },
  ...CONVERSATION_ANALYSIS_TYPES.map((value) => ({ value, label: analysisTypeLabel(value) })),
]

const CHIP =
  "inline-flex h-8 items-center gap-2 rounded-pill bg-surface-1 px-3 text-[12px] text-ink-secondary shadow-card"

const OPTION_PILL =
  "inline-flex h-10 cursor-pointer items-center gap-2 rounded-pill bg-surface-2 px-3.5 text-sm font-medium text-ink-primary transition-colors hover:bg-border"

const PANEL = "rounded-[16px] bg-surface-2 p-4"
const PANEL_TITLE = "mb-2 text-[12px] font-semibold uppercase tracking-wide text-ink-muted"

/** One glyph per kind of analysis, so the list scans without reading. */
const TYPE_ICONS: Record<string, React.ReactNode> = {
  summary: <path d="M5 6h14M5 11h14M5 16h9" />,
  sentiment: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M8.5 14.5a4.5 4.5 0 0 0 7 0M9 9.5h.01M15 9.5h.01" />
    </>
  ),
  action_items: <path d="M4 7l2 2 3-3M4 15l2 2 3-3M12 8h8M12 16h8" />,
  key_topics: <path d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18" />,
}

function TypeDisc({
  type,
  active,
  size = "md",
}: {
  type: string
  active: boolean
  size?: "md" | "lg"
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full transition-colors",
        size === "lg" ? "h-12 w-12" : "h-9 w-9",
        active ? "bg-volt text-volt-ink" : "bg-surface-2 text-ink-primary group-hover:bg-surface-1",
      )}
    >
      <Icon className={size === "lg" ? "h-5 w-5" : "h-4 w-4"}>
        {TYPE_ICONS[type] ?? TYPE_ICONS.summary}
      </Icon>
    </span>
  )
}

type RequestForm = {
  subjectType: string
  subjectId: string
  types: ConversationAnalysisType[]
  queued: boolean
}

const EMPTY_FORM: RequestForm = {
  subjectType: "email_thread",
  subjectId: "",
  types: ["summary"],
  queued: false,
}

export default function ConversationIntelligencePage() {
  // The model is installation configuration: system admins only (the API
  // returns it as null for everyone else).
  const isSystemAdmin = useWorkspaceAccess().isSystemAdmin
  const [rows, setRows] = useState<ConversationAnalysis[]>([])
  const [status, setStatus] = useState<ConversationIntelligenceStatus | null>(null)
  const [statusFilter, setStatusFilter] = useState("")
  const [typeFilter, setTypeFilter] = useState("")
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detail, setDetail] = useState<ConversationAnalysisDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [detailLoading, setDetailLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [problem, setProblem] = useState<Problem | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [requestOpen, setRequestOpen] = useState(false)
  const [form, setForm] = useState<RequestForm>(EMPTY_FORM)
  const [working, setWorking] = useState(false)
  /** Raised to read the open analysis again. */
  const [detailVersion, setDetailVersion] = useState(0)
  /** A problem belongs to where it happened: to the dialog or to the page behind it. */
  const showRequest = (open: boolean) => {
    setProblem(null)
    setRequestOpen(open)
  }
  // Asking needs a provider. Until the API has answered, the page assumes there is one.
  const canAsk = status?.configured !== false

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({ limit: "25" })
      if (statusFilter !== "") qs.set("status", statusFilter)
      if (typeFilter !== "") qs.set("analysisType", typeFilter)
      const res = await apiFetchRaw<ConversationAnalysesResponse>(
        `/api/v1/conversation-intelligence/analyses?${qs.toString()}`,
      )
      setRows(res.data)
      setSelectedId((current) =>
        current !== null && res.data.some((row) => row.id === current)
          ? current
          : (res.data[0]?.id ?? null),
      )
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load conversation intelligence.")
    } finally {
      setLoading(false)
    }
  }, [statusFilter, typeFilter])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    let cancelled = false
    void apiFetch<ConversationIntelligenceStatus>("/api/v1/conversation-intelligence/status")
      .then((value) => {
        if (!cancelled) setStatus(value)
      })
      .catch(() => {
        // A missing status panel must not break the page.
        if (!cancelled) setStatus(null)
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (selectedId === null) {
      setDetail(null)
      return
    }
    let cancelled = false
    setDetailLoading(true)
    void apiFetch<ConversationAnalysisDetail>(
      `/api/v1/conversation-intelligence/analyses/${selectedId}`,
    )
      .then((value) => {
        if (!cancelled) setDetail(value)
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setDetail(null)
          setProblem({
            message:
              err instanceof ApiError && err.code === "NOT_FOUND"
                ? "That analysis is no longer available to you."
                : "Could not open that analysis.",
            reason: null,
          })
        }
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [selectedId, detailVersion])

  const analysableSubjectTypes = useMemo(
    () =>
      SUBJECT_TYPE_OPTIONS.filter((option) =>
        status === null ? true : status.subjectTypes.includes(option.value),
      ),
    [status],
  )

  const toggleType = (type: ConversationAnalysisType) => {
    setForm((current) => ({
      ...current,
      types: current.types.includes(type)
        ? current.types.filter((value) => value !== type)
        : [...current.types, type],
    }))
  }

  const submitRequest = async () => {
    if (form.subjectId.trim() === "") {
      setProblem({ message: "Paste the id of the conversation you want analysed.", reason: null })
      return
    }
    if (form.types.length === 0) {
      setProblem({ message: "Pick at least one kind of analysis.", reason: null })
      return
    }
    setWorking(true)
    setProblem(null)
    try {
      const path = form.queued
        ? "/api/v1/conversation-intelligence/analyses/queue"
        : "/api/v1/conversation-intelligence/analyses"
      const created = await apiFetch<ConversationAnalysis[]>(path, {
        method: "POST",
        body: {
          subjectType: form.subjectType,
          subjectId: form.subjectId.trim(),
          types: form.types,
        },
      })
      setRequestOpen(false)
      setForm(EMPTY_FORM)
      setNotice(
        form.queued
          ? "Started. The results appear here when they are ready."
          : `Analysed. ${String(created.length)} result${created.length === 1 ? "" : "s"} added.`,
      )
      setSelectedId(created[0]?.id ?? null)
      await load()
    } catch (err) {
      setProblem(
        err instanceof ApiError && err.code === "NOT_FOUND"
          ? { message: "No conversation with that id that you can read.", reason: null }
          : problemOf(err, "Could not run the analysis."),
      )
    } finally {
      setWorking(false)
    }
  }

  const proposeItem = async (analysisId: string, itemIndex: number) => {
    setWorking(true)
    setProblem(null)
    setNotice(null)
    try {
      const outcome = await apiFetch<ConversationProposalResponse>(
        `/api/v1/conversation-intelligence/analyses/${analysisId}/action-items/propose`,
        { method: "POST", body: { itemIndex } },
      )
      setNotice(
        outcome.request.status === "pending"
          ? "Proposed. It waits in AI approvals, and nothing has been created yet."
          : outcome.applied
            ? "The task was created. Your workspace lets Wax do this without asking."
            : outcome.request.status === "rejected"
              ? "It was not created, because your workspace does not allow it."
              : "It was approved, but the task could not be created. See AI approvals.",
      )
    } catch (err) {
      setProblem(problemOf(err, "Could not propose that action item."))
    } finally {
      setWorking(false)
    }
  }

  const selected = detail

  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader
        eyebrow="Automate & AI"
        title="Conversation intelligence"
        description="Summaries, sentiment, action items and topics for conversations you can already read. Nothing here changes a record on its own."
        actions={
          canAsk ? (
            <Button size="lg" onClick={() => showRequest(true)}>
              <Icon className="h-4 w-4">{PAGE_ICONS.plus}</Icon>
              Analyse a conversation
            </Button>
          ) : undefined
        }
      />

      <WaxNotice text="New conversations cannot be analysed until it is connected. What is here stays readable." />

      {status !== null && canAsk ? (
        <ul aria-label="Analysis limits" className="-mt-1 mb-4 flex flex-wrap gap-2">
          {isSystemAdmin && status.model !== null && status.model !== "" ? (
            <li className={CHIP}>
              <span aria-hidden="true" className="h-2 w-2 rounded-full bg-brand" />
              {status.model}
            </li>
          ) : null}
          <li className={CHIP}>
            up to{" "}
            <span className="font-semibold tabular-nums text-ink-primary">
              {status.maxSourceChars.toLocaleString("en-GB")}
            </span>{" "}
            characters per analysis
          </li>
          <li className={CHIP}>
            {status.queued ? "can run in the background" : "runs while you wait"}
          </li>
        </ul>
      ) : null}

      {notice !== null ? (
        <p
          role="status"
          className="mb-4 flex items-start gap-2.5 rounded-[16px] bg-surface-1 px-4 py-3 text-sm text-ink-primary shadow-card"
        >
          <span
            aria-hidden="true"
            className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-volt text-[11px] font-bold text-volt-ink"
          >
            ✓
          </span>
          {notice}
        </p>
      ) : null}
      {problem !== null && !requestOpen ? <WaxProblem problem={problem} className="mb-4" /> : null}

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[360px_minmax(0,1fr)]">
        <Card as="aside" aria-labelledby="ci-list-title" className="p-4 md:p-4">
          <CardHeader
            id="ci-list-title"
            title="Analyses"
            className="mb-3 px-1"
            subtitle={loading ? undefined : `${String(rows.length)} shown`}
          />
          <div className="mb-3 grid grid-cols-2 gap-2">
            <Select
              aria-label="Filter by status"
              value={statusFilter}
              options={STATUS_OPTIONS}
              onChange={(event) => setStatusFilter(event.target.value)}
              className="rounded-pill border-transparent bg-surface-2"
            />
            <Select
              aria-label="Filter by kind of analysis"
              value={typeFilter}
              options={TYPE_FILTER_OPTIONS}
              onChange={(event) => setTypeFilter(event.target.value)}
              className="rounded-pill border-transparent bg-surface-2"
            />
          </div>

          {loading ? (
            <div aria-busy="true" className="flex flex-col gap-2">
              <AnalysisRowsSkeleton />
            </div>
          ) : error !== null ? (
            <ErrorState message={error} onRetry={() => void load()} />
          ) : rows.length === 0 ? (
            <EmptyState
              className="px-2"
              title="No analyses yet"
              description={
                canAsk
                  ? "Pick a conversation you can read and ask for a summary, a sentiment read, its action items or its key topics."
                  : "They appear here once Wax is set up."
              }
              action={
                canAsk ? (
                  <Button onClick={() => showRequest(true)}>Analyse a conversation</Button>
                ) : undefined
              }
            />
          ) : (
            <ul className="flex flex-col gap-1">
              {rows.map((row) => (
                <li key={row.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(row.id)}
                    aria-current={row.id === selectedId}
                    className="group flex w-full items-start gap-3 rounded-[16px] p-3 text-left transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong aria-[current=true]:bg-surface-2 aria-[current=true]:ring-1 aria-[current=true]:ring-border-strong"
                  >
                    <TypeDisc type={row.analysisType} active={row.id === selectedId} />
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-semibold text-ink-primary">
                          {analysisTypeLabel(row.analysisType)}
                        </span>
                        <Badge tone={analysisStatusTone(row.status)}>
                          {analysisStatusLabel(row.status)}
                        </Badge>
                      </span>
                      <span className="line-clamp-2 text-[13px] text-ink-secondary">
                        {describeAnalysisRow(row)}
                      </span>
                      <span className="text-[12px] text-ink-muted">
                        {subjectTypeLabel(row.subjectType)} ·{" "}
                        {formatConversationTimestamp(row.createdAt)}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="flex min-w-0 flex-col gap-4">
          {detailLoading ? (
            <div aria-busy="true" className="flex flex-col gap-4">
              <DetailSkeleton />
            </div>
          ) : selected === null ? (
            <Card>
              <EmptyState
                title="Nothing selected"
                description="Choose an analysis to see what it found and the conversation it read."
              />
            </Card>
          ) : (
            <AnalysisDetail
              detail={selected}
              working={working}
              onPropose={(index) => void proposeItem(selected.analysis.id, index)}
              onCheckAgain={() => {
                setDetailVersion((version) => version + 1)
                void load()
              }}
            />
          )}
        </div>
      </div>

      <Dialog
        open={requestOpen}
        onOpenChange={showRequest}
        title="Analyse a conversation"
        description="You can only analyse a conversation you are allowed to read. The analysis inherits exactly that visibility."
      >
        <div className="flex flex-col gap-4">
          <Field label="Channel" htmlFor="ci-subject-type">
            <Select
              id="ci-subject-type"
              value={form.subjectType}
              options={analysableSubjectTypes}
              onChange={(event) => setForm({ ...form, subjectType: event.target.value })}
            />
          </Field>
          <Field
            label="Conversation id"
            htmlFor="ci-subject-id"
            hint="The id of the email thread or call, from its own page."
          >
            <TextField
              id="ci-subject-id"
              value={form.subjectId}
              onChange={(event) => setForm({ ...form, subjectId: event.target.value })}
            />
          </Field>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-semibold text-ink-primary">What to produce</legend>
            <div className="flex flex-wrap gap-2">
              {CONVERSATION_ANALYSIS_TYPES.map((type) => (
                <label key={type} className={OPTION_PILL}>
                  <Checkbox
                    checked={form.types.includes(type)}
                    onChange={() => toggleType(type)}
                    aria-label={analysisTypeLabel(type)}
                  />
                  {analysisTypeLabel(type)}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="flex cursor-pointer items-center gap-2.5 rounded-[16px] bg-surface-2 px-4 py-3 text-sm text-ink-primary">
            <Checkbox
              checked={form.queued}
              onChange={() => setForm({ ...form, queued: !form.queued })}
              aria-label="Run in the background"
            />
            Run in the background instead of waiting
          </label>
          {problem !== null ? <WaxProblem problem={problem} /> : null}
          <div className="flex justify-end gap-2 pt-1">
            <Button variant="ghost" onClick={() => showRequest(false)} disabled={working}>
              Cancel
            </Button>
            <Button onClick={() => void submitRequest()} disabled={working}>
              {working ? "Working…" : form.queued ? "Start" : "Analyse now"}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  )
}

function AnalysisDetail({
  detail,
  working,
  onPropose,
  onCheckAgain,
}: {
  detail: ConversationAnalysisDetail
  working: boolean
  onPropose: (itemIndex: number) => void
  onCheckAgain: () => void
}) {
  const access = useWorkspaceAccess()
  const isSystemAdmin = access.isSystemAdmin
  // Proposing goes through the AI approval queue as a `create` request,
  // which needs run_ai and create.
  const canPropose = access.can("run_ai") && access.can("create")
  const { analysis, subject } = detail
  const sentiment = sentimentOf(analysis.output)
  const items = actionItemsOf(analysis.output)
  const topics = topicsOf(analysis.output)
  const highlights = highlightsOf(analysis.output)
  const summary = summaryTextOf(analysis.output)

  return (
    <>
      <Card as="article" aria-labelledby="ci-detail-title">
        <header className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-start">
          <TypeDisc type={analysis.analysisType} active size="lg" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2
                id="ci-detail-title"
                className="text-[24px] font-light leading-tight tracking-[-0.03em] text-ink-primary"
              >
                {analysisTypeLabel(analysis.analysisType)}
              </h2>
              <Badge tone={analysisStatusTone(analysis.status)}>
                {analysisStatusLabel(analysis.status)}
              </Badge>
              <Badge tone="secondary">{subjectTypeLabel(analysis.subjectType)}</Badge>
            </div>
            <p className="mt-1.5 text-[13px] text-ink-secondary">
              {describeAnalysisAttribution(analysis, isSystemAdmin)}
            </p>
            <p className="text-[13px] text-ink-muted">{describeAnalysisBounds(analysis)}</p>
          </div>
        </header>

        <div className="flex flex-col gap-3">
          {analysis.status === "failed" ? (
            <div className="rounded-[16px] bg-surface-2">
              <ErrorState
                className="py-8"
                message={`${analysisFailure(analysis)} Nothing was changed.`}
              />
            </div>
          ) : null}

          {isUnfinished(analysis.status) ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[16px] bg-surface-2 p-4">
              <p className="text-sm text-ink-secondary">
                {analysis.status === "running"
                  ? "Wax is reading the conversation now."
                  : "Waiting for its turn."}
              </p>
              <Button variant="outline" size="sm" onClick={onCheckAgain}>
                Check again
              </Button>
            </div>
          ) : null}

          {summary !== "" ? (
            <section className={PANEL}>
              <h3 className={PANEL_TITLE}>Summary</h3>
              <p className="text-[15px] leading-relaxed text-ink-primary">{summary}</p>
              {highlights.length > 0 ? (
                <ul className="mt-3 flex flex-col gap-1.5 text-sm text-ink-secondary">
                  {highlights.map((highlight) => (
                    <li key={highlight} className="flex gap-2.5">
                      <span
                        aria-hidden="true"
                        className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-ink-muted"
                      />
                      {highlight}
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          ) : null}

          {sentiment !== null ? (
            <section className={PANEL}>
              <h3 className={PANEL_TITLE}>Sentiment</h3>
              <div className="flex flex-wrap items-center gap-2.5">
                <Badge tone={sentimentTone(sentiment.label)}>{sentiment.label}</Badge>
                {sentiment.score !== null ? (
                  <span className="text-[13px] text-ink-muted">
                    score{" "}
                    <span className="font-semibold tabular-nums text-ink-primary">
                      {sentiment.score}
                    </span>
                  </span>
                ) : null}
              </div>
              {sentiment.rationale !== "" ? (
                <p className="mt-2.5 text-sm leading-relaxed text-ink-primary">
                  {sentiment.rationale}
                </p>
              ) : null}
              {/* Always shown. The product promises a transparent caveat. */}
              {sentiment.caveat !== "" ? (
                <p className="mt-2.5 border-t border-border pt-2.5 text-[12px] text-ink-muted">
                  {sentiment.caveat}
                </p>
              ) : null}
            </section>
          ) : null}

          {analysis.analysisType === "action_items" && analysis.status === "succeeded" ? (
            <section className="flex flex-col gap-2">
              <h3 className="text-[15px] font-semibold text-ink-primary">Action items</h3>
              <p className="text-[13px] text-ink-muted">
                These are suggestions, not tasks. Proposing one sends it to the AI approval queue;
                nothing is created until somebody approves it.
              </p>
              {items.length === 0 ? (
                <div className="rounded-[16px] bg-surface-2">
                  <EmptyState
                    className="py-8"
                    title="No commitments found"
                    description="The model did not find anything somebody promised to do."
                  />
                </div>
              ) : (
                <ul className="flex flex-col gap-2">
                  {items.map((item, index) => (
                    <li
                      key={`${item.title}-${String(index)}`}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-[16px] bg-surface-2 p-3 pl-4"
                    >
                      <div className="flex min-w-0 flex-col">
                        <span className="text-sm font-semibold text-ink-primary">{item.title}</span>
                        <span className="text-[12px] text-ink-muted">
                          {item.owner ?? "No owner named"}
                          {item.dueDate === null ? "" : ` · due ${item.dueDate}`}
                        </span>
                      </div>
                      {canPropose ? (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={working}
                          onClick={() => onPropose(index)}
                          aria-label={`Propose "${item.title}" as a task for approval`}
                        >
                          Propose as task
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : null}

          {topics.length > 0 ? (
            <section className="flex flex-wrap gap-2">
              {topics.map((topic) => (
                <span
                  key={topic.topic}
                  className="inline-flex h-8 items-center gap-1.5 rounded-pill bg-surface-2 px-3 text-[13px] font-medium text-ink-primary"
                >
                  {topic.topic}
                  {topic.mentions === null ? null : (
                    <span className="rounded-pill bg-surface-1 px-1.5 text-[11px] font-semibold tabular-nums text-ink-secondary">
                      {topic.mentions}
                    </span>
                  )}
                </span>
              ))}
            </section>
          ) : null}
        </div>
      </Card>

      <Card aria-labelledby="ci-transcript-title">
        <CardHeader
          id="ci-transcript-title"
          title="The conversation this read"
          subtitle={
            subject === null
              ? undefined
              : `${subject.title} · ${subject.participants.join(", ")} · ${formatConversationTimestamp(subject.occurredAt)}`
          }
        />
        {subject === null ? (
          <EmptyState
            title="Conversation unavailable"
            description="You can no longer read the conversation this analysis describes."
          />
        ) : (
          <ol className="flex flex-col gap-3">
            {subject.turns.map((turn, index) => (
              <li key={`${turn.speaker}-${String(index)}`} className="flex items-start gap-3">
                <Monogram name={turn.speaker} size="sm" />
                <div className="min-w-0 flex-1 rounded-[16px] rounded-tl-[6px] bg-surface-2 px-4 py-3">
                  <p className="text-[12px] font-semibold text-ink-secondary">
                    {turn.speaker}
                    {turn.at === null ? (
                      ""
                    ) : (
                      <span className="font-normal text-ink-muted">
                        {` · ${formatConversationTimestamp(turn.at) || turn.at}`}
                      </span>
                    )}
                  </p>
                  <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-ink-primary">
                    {turn.text}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        )}
      </Card>
    </>
  )
}
