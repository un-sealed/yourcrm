"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Skeleton,
  Tooltip,
  cn,
} from "@unsealed-crm/ui"
import { useQueryClient } from "@tanstack/react-query"
import { ApiError, apiFetch, apiFetchRaw, problemOf, type Problem } from "@/lib/api-client"
import { useWax, WAX_USAGE_QUERY_KEY } from "@/lib/use-wax"
import { WAX } from "@/lib/wax"
import { Icon, PAGE_ICONS, PageHeader } from "@/components/page"
import { CopyButton } from "@/components/copy-button"
import { WaxIcon } from "@/components/wax-icon"
import { WaxAllowance, WaxNotSetUp, WaxProblem } from "@/components/wax-notice"
import { AnswerBody, SourcesPanel, type SourceEntry } from "./answer-view"
import { parseToolDataset } from "./answer"
import {
  describeAttribution,
  formatTimestamp,
  isChatBubble,
  type AiAskResponse,
  type AiConversation,
  type AiConversationDetail,
  type AiConversationsResponse,
  type AiMessage,
  type AiRun,
} from "./types"

/**
 * Wax — Ask Your CRM (spec 34-ai-assistant, P0).
 *
 * Chat over the workspace's own data. Users meet "Wax" and its robot icon;
 * the model behind it is shown to system admins only (the API nulls it for
 * everyone else). Three things this page must always make visible, because
 * they are product principles rather than polish:
 *
 *  1. **That an AI answered, and how** — every assistant turn carries a
 *     token count and latency line, plus the model for admins (§14).
 *  2. **What the assistant looked at** — tool calls are shown with their
 *     outcome and scope, so an answer is auditable by the person reading
 *     it (§3, tool-call transparency).
 *  3. **That it is read-only** — P0 cannot change anything, and says so.
 *
 * Answers arrive whole (no SSE in P0): the composer shows a pending turn
 * while the request is in flight, which keeps the UI honest about latency
 * without pretending to stream.
 */

const SUGGESTIONS = [
  "How many deals are in each stage?",
  "Which of my tasks are overdue?",
  "List the companies added this month",
]

const LOCK_ICON = (
  <>
    <rect x="5" y="11" width="14" height="10" rx="2.5" />
    <path d="M8 11V8a4 4 0 0 1 8 0v3" />
  </>
)

export default function AiAssistantPage() {
  const [conversations, setConversations] = useState<AiConversation[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [detail, setDetail] = useState<AiConversationDetail | null>(null)
  const wax = useWax()
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState("")
  const [pending, setPending] = useState<string | null>(null)
  const [listLoading, setListLoading] = useState(true)
  const [threadLoading, setThreadLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [problem, setProblem] = useState<Problem | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<AiConversation | null>(null)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const endRef = useRef<HTMLDivElement | null>(null)

  const loadConversations = useCallback(async () => {
    setListLoading(true)
    setError(null)
    try {
      const res = await apiFetchRaw<AiConversationsResponse>("/api/v1/ai/conversations?limit=25")
      setConversations(res.data)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load your conversations.")
    } finally {
      setListLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadConversations()
  }, [loadConversations])

  const openConversation = useCallback(async (id: string) => {
    setActiveId(id)
    setSidebarOpen(false)
    setThreadLoading(true)
    setProblem(null)
    try {
      setDetail(await apiFetch<AiConversationDetail>(`/api/v1/ai/conversations/${id}`))
    } catch (err) {
      setProblem(problemOf(err, "Could not open that conversation."))
    } finally {
      setThreadLoading(false)
    }
  }, [])

  const startNew = useCallback(() => {
    setActiveId(null)
    setDetail(null)
    setProblem(null)
    setSidebarOpen(false)
  }, [])

  const send = useCallback(
    async (text: string) => {
      const message = text.trim()
      if (message === "" || pending !== null) return
      setPending(message)
      setDraft("")
      setProblem(null)
      try {
        const answer = await apiFetch<AiAskResponse>("/api/v1/ai/chat", {
          method: "POST",
          body: { message, ...(activeId === null ? {} : { conversationId: activeId }) },
        })
        setActiveId(answer.conversation.id)
        setDetail((current) => {
          const base =
            current && current.conversation.id === answer.conversation.id
              ? current
              : { conversation: answer.conversation, messages: [], runs: [] }
          return {
            conversation: answer.conversation,
            messages: [...base.messages, answer.userMessage, answer.assistantMessage],
            runs: [...base.runs, answer.run],
          }
        })
        // The ask response carries only the two prose messages. The tool rows
        // that back the answer — and the datasets inside them — live on the
        // conversation, so without this refetch the tool-call badges and the
        // data panel appeared only after the conversation was reopened, which
        // is exactly the turn a reader most wants to audit.
        try {
          setDetail(
            await apiFetch<AiConversationDetail>(
              `/api/v1/ai/conversations/${answer.conversation.id}`,
            ),
          )
        } catch {
          // Non-fatal: the optimistic thread above already shows the answer.
        }
        setConversations((current) =>
          current.some((row) => row.id === answer.conversation.id)
            ? current.map((row) => (row.id === answer.conversation.id ? answer.conversation : row))
            : [answer.conversation, ...current],
        )
      } catch (err) {
        setProblem(problemOf(err, "Wax could not answer. Please try again."))
        setDraft(message)
      } finally {
        setPending(null)
        void queryClient.invalidateQueries({ queryKey: WAX_USAGE_QUERY_KEY })
      }
    },
    [activeId, pending, queryClient],
  )

  const remove = useCallback(async (conversation: AiConversation) => {
    try {
      await apiFetch(`/api/v1/ai/conversations/${conversation.id}`, { method: "DELETE" })
      setConversations((current) => current.filter((row) => row.id !== conversation.id))
      setActiveId((current) => (current === conversation.id ? null : current))
      setDetail((current) => (current?.conversation.id === conversation.id ? null : current))
    } catch (err) {
      setProblem(problemOf(err, "Could not delete that conversation."))
    } finally {
      setConfirmDelete(null)
    }
  }, [])

  const runsById = useMemo(() => {
    const map = new Map<string, AiRun>()
    for (const run of detail?.runs ?? []) map.set(run.id, run)
    return map
  }, [detail])

  const bubbles = useMemo(() => (detail?.messages ?? []).filter(isChatBubble), [detail])

  useEffect(() => {
    // An empty chat starts at its top; on a phone its text is taller than its box.
    if (bubbles.length === 0 && pending === null) return
    endRef.current?.scrollIntoView({ block: "end" })
  }, [bubbles.length, pending])

  return (
    <div className="mx-auto flex h-full min-h-[600px] max-w-[1440px] flex-col">
      <PageHeader
        eyebrow="AI assistant"
        title={WAX.name}
        description="Ask Wax about your CRM data. Answers only ever cover records you are allowed to see, and Wax cannot change anything yet."
        actions={
          <>
            {/* Admin-only: the API returns a null model to everyone else. */}
            {wax.status?.model ? (
              <span
                title={`Provider: ${wax.status.providerId ?? ""}`}
                className="inline-flex h-11 items-center gap-2 rounded-pill bg-surface-1 px-4 text-[13px] font-semibold text-ink-secondary shadow-card"
              >
                <WaxIcon className="h-4 w-4 text-ink-muted" />
                {wax.status.model}
              </span>
            ) : null}
            <Button
              variant="outline"
              size="lg"
              onClick={() => setSidebarOpen((open) => !open)}
              className="md:hidden"
            >
              History
            </Button>
            {wax.notSetUp ? null : (
              <Button size="lg" onClick={startNew}>
                <Icon className="h-4 w-4">{PAGE_ICONS.plus}</Icon>
                New chat
              </Button>
            )}
          </>
        }
      />

      <div className="flex min-h-0 flex-1 gap-4">
        <aside
          className={`${sidebarOpen ? "flex" : "hidden"} w-full shrink-0 flex-col rounded-card bg-surface-1 p-3 shadow-card md:flex md:w-72`}
          aria-label="Conversation history"
        >
          <p className="px-3 pb-2 pt-2 text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
            Recent chats
          </p>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {listLoading ? (
              <div className="flex flex-col gap-2" aria-busy="true" aria-label="Loading history">
                <Skeleton className="h-11 w-full rounded-pill" />
                <Skeleton className="h-11 w-full rounded-pill" />
                <Skeleton className="h-11 w-full rounded-pill" />
              </div>
            ) : error !== null ? (
              <ErrorState message={error} onRetry={() => void loadConversations()} />
            ) : conversations.length === 0 ? (
              <p className="rounded-[16px] bg-surface-2 p-4 text-sm text-ink-muted">
                No conversations yet.
              </p>
            ) : (
              <ul className="flex flex-col gap-1">
                {conversations.map((conversation) => {
                  const active = conversation.id === activeId
                  return (
                    <li
                      key={conversation.id}
                      className={cn(
                        "group flex items-center gap-1 rounded-pill pr-1 transition-colors",
                        active ? "bg-surface-2" : "hover:bg-surface-2",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => void openConversation(conversation.id)}
                        aria-current={active ? "true" : undefined}
                        className={cn(
                          "flex h-11 min-w-0 flex-1 items-center gap-2.5 rounded-pill pl-3 pr-2 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong",
                          active ? "font-semibold text-ink-primary" : "text-ink-secondary",
                        )}
                        title={conversation.title}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            "h-2 w-2 shrink-0 rounded-full",
                            active ? "bg-volt ring-2 ring-volt-ink/80" : "bg-border-strong",
                          )}
                        />
                        <span className="truncate">{conversation.title}</span>
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${conversation.title}`}
                        onClick={() => setConfirmDelete(conversation)}
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-bad-soft hover:text-bad focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
                      >
                        <Icon className="h-4 w-4">{PAGE_ICONS.trash}</Icon>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
          {wax.notSetUp ? null : <WaxAllowance className="mt-3 shrink-0" />}
        </aside>

        <section
          className={`${sidebarOpen ? "hidden" : "flex"} min-h-0 flex-1 flex-col overflow-hidden rounded-card bg-surface-1 shadow-card md:flex`}
          aria-label="Conversation"
        >
          <div className="flex-1 overflow-y-auto px-4 py-5 md:px-8 md:py-7">
            {threadLoading ? (
              <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading messages">
                <Skeleton className="ml-auto h-12 w-1/2 rounded-[22px]" />
                <Skeleton className="h-32 w-full rounded-[22px]" />
                <Skeleton className="ml-auto h-12 w-1/3 rounded-[22px]" />
              </div>
            ) : bubbles.length === 0 && pending === null && wax.notSetUp ? (
              <div className="flex min-h-full items-center justify-center">
                <WaxNotSetUp />
              </div>
            ) : bubbles.length === 0 && pending === null ? (
              <div className="flex min-h-full items-center justify-center">
                <EmptyState
                  icon={<WaxIcon className="h-6 w-6" />}
                  title="Ask Wax your first question"
                  description={`${WAX.intro} Try one of these:`}
                  action={
                    <div className="flex max-w-xl flex-wrap justify-center gap-2">
                      {SUGGESTIONS.map((suggestion) => (
                        <button
                          key={suggestion}
                          type="button"
                          onClick={() => void send(suggestion)}
                          className="inline-flex h-10 items-center gap-2 rounded-pill bg-surface-2 px-4 text-[13px] font-semibold text-ink-primary transition-colors hover:bg-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
                        >
                          {suggestion}
                          <Icon className="h-3.5 w-3.5 text-ink-muted">
                            {PAGE_ICONS.arrowUpRight}
                          </Icon>
                        </button>
                      ))}
                    </div>
                  }
                />
              </div>
            ) : (
              <ol className="mx-auto flex max-w-4xl flex-col gap-6">
                {bubbles.map((message) => (
                  <AiBubble
                    key={message.id}
                    message={message}
                    run={message.runId === null ? undefined : runsById.get(message.runId)}
                    toolRows={(detail?.messages ?? []).filter(
                      (row) => row.role === "tool" && row.runId === message.runId,
                    )}
                  />
                ))}
                {pending !== null ? (
                  <>
                    <li className="flex flex-col items-end gap-1.5">
                      <div className="max-w-[80%] whitespace-pre-wrap rounded-[22px] rounded-br-[8px] bg-brand px-4 py-2.5 text-[14.5px] leading-relaxed text-surface-1">
                        {pending}
                      </div>
                    </li>
                    <li className="flex items-start gap-3" role="status" aria-live="polite">
                      <span
                        aria-hidden="true"
                        className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-volt text-volt-ink [--wax-light:#fff]"
                      >
                        <WaxIcon className="h-4 w-4" thinking />
                      </span>
                      <div className="flex min-w-0 flex-1 flex-col gap-2.5 pt-1.5">
                        <p className="text-[13px] font-semibold text-ink-primary">
                          {WAX.name}{" "}
                          <span className="font-normal text-ink-muted">
                            is looking through your CRM…
                          </span>
                        </p>
                        <Skeleton className="h-3.5 w-3/4 rounded-pill" />
                        <Skeleton className="h-3.5 w-1/2 rounded-pill" />
                      </div>
                    </li>
                  </>
                ) : null}
              </ol>
            )}
            <div ref={endRef} />
          </div>

          {wax.notSetUp ? (
            problem === null && bubbles.length === 0 ? null : (
              <div className="border-t border-border px-4 py-4">
                {problem !== null ? (
                  <WaxProblem problem={problem} className="mx-auto max-w-4xl" />
                ) : (
                  <p className="text-center text-[13px] text-ink-muted">
                    Wax is not set up at the moment. You can still read your earlier chats.
                  </p>
                )}
              </div>
            )
          ) : (
            <form
              className="border-t border-border p-3 md:px-6 md:py-4"
              onSubmit={(event) => {
                event.preventDefault()
                void send(draft)
              }}
            >
              {problem !== null ? (
                <WaxProblem problem={problem} className="mx-auto mb-3 max-w-4xl" />
              ) : null}
              <label htmlFor="ai-question" className="sr-only">
                Your question
              </label>
              <div className="mx-auto flex max-w-4xl items-end gap-2 rounded-[28px] bg-surface-2 p-2 pl-5 transition-shadow focus-within:ring-4 focus-within:ring-brand/10">
                <textarea
                  id="ai-question"
                  rows={2}
                  value={draft}
                  placeholder="Ask Wax about deals, people, tasks…"
                  disabled={pending !== null}
                  onChange={(event) => setDraft(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault()
                      void send(draft)
                    }
                  }}
                  className="max-h-40 min-h-[44px] flex-1 resize-none bg-transparent py-2.5 text-[15px] text-ink-primary outline-none placeholder:text-ink-muted disabled:opacity-60"
                />
                <Button
                  type="submit"
                  variant="accent"
                  size="lg"
                  disabled={pending !== null || draft.trim() === ""}
                  className="shrink-0"
                >
                  {pending !== null ? "Sending…" : "Send"}
                  <Icon className="h-4 w-4">{PAGE_ICONS.arrowRight}</Icon>
                </Button>
              </div>
              <p className="mx-auto mt-2 flex max-w-4xl items-center justify-center gap-1.5 text-[12px] text-ink-muted">
                <Icon className="h-3.5 w-3.5">{LOCK_ICON}</Icon>
                Read-only in this release: Wax can look things up, not change them.
              </p>
            </form>
          )}
        </section>
      </div>

      <ConfirmDialog
        open={confirmDelete !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmDelete(null)
        }}
        title="Delete conversation"
        description={`“${confirmDelete?.title ?? ""}” and its transcript will be removed.`}
        confirmLabel="Delete"
        danger
        onConfirm={() => {
          if (confirmDelete) void remove(confirmDelete)
        }}
      />
    </div>
  )
}

/** One chat turn: the text, who produced it, and what it looked at. */
function AiBubble({
  message,
  run,
  toolRows,
}: {
  message: AiMessage
  run: AiRun | undefined
  toolRows: AiMessage[]
}) {
  const [showSources, setShowSources] = useState(false)
  const sourcesRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (showSources) sourcesRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" })
  }, [showSources])
  const mine = message.role === "user"

  if (mine) {
    return (
      <li className="flex flex-col items-end gap-1.5">
        <div className="max-w-[80%] whitespace-pre-wrap rounded-[22px] rounded-br-[8px] bg-brand px-4 py-2.5 text-[14.5px] leading-relaxed text-surface-1">
          {message.content}
        </div>
      </li>
    )
  }

  // Every lookup behind the answer, with the rows it returned when the
  // result is a dataset (an error payload or object list yields none).
  const sources: SourceEntry[] = toolRows.map((row) => {
    const report = (row.toolCalls ?? {}) as { outcome?: string; summary?: string }
    return {
      id: row.id,
      tool: row.toolName ?? "tool",
      summary: report.summary ?? null,
      outcome: (report.outcome ?? "succeeded") as SourceEntry["outcome"],
      dataset: parseToolDataset(row.content),
    }
  })
  const rowsRead = sources.reduce(
    (sum, source) => sum + (source.dataset?.rowCount ?? source.dataset?.rows.length ?? 0),
    0,
  )
  const failed = sources.filter((source) => source.outcome !== "succeeded").length
  const model = message.model ?? run?.model ?? null
  const seconds = run ? (run.latencyMs / 1000).toFixed(1) : null

  return (
    <li className="flex items-start gap-3">
      <span
        aria-hidden="true"
        className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-volt text-volt-ink [--wax-light:#fff]"
      >
        <WaxIcon className="h-4 w-4" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <p className="flex h-8 flex-wrap items-center gap-x-2 text-[13px]">
          <span className="font-semibold text-ink-primary">{WAX.name}</span>
          {model !== null ? (
            <span className="rounded-pill bg-surface-2 px-2 py-0.5 text-[11.5px] font-medium text-ink-secondary">
              {model}
            </span>
          ) : null}
          {seconds !== null ? <span className="text-ink-muted">{seconds}s</span> : null}
        </p>

        {/* The answer sits on the card itself: a table or list in a tinted
            bubble read as a box inside a box. */}
        <div className="mt-1.5">
          <AnswerBody content={message.content} />
        </div>

        <div className="-ml-3 mt-2 flex flex-wrap items-center gap-1">
          <CopyButton text={message.content} label="Copy answer" />
          {sources.length > 0 ? (
            <button
              type="button"
              aria-expanded={showSources}
              onClick={() => setShowSources((value) => !value)}
              className="inline-flex h-8 items-center gap-1.5 rounded-pill px-3 text-[12.5px] font-semibold text-ink-secondary transition-colors hover:bg-surface-2 hover:text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="h-3.5 w-3.5"
              >
                <ellipse cx="12" cy="5" rx="8" ry="3" />
                <path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" />
              </svg>
              {sources.length} {sources.length === 1 ? "lookup" : "lookups"}
              {rowsRead > 0 ? ` · ${String(rowsRead)} rows` : ""}
              {failed > 0 ? (
                <span className="rounded-pill bg-warn-soft px-1.5 text-[11px] text-warn">
                  {failed} failed
                </span>
              ) : null}
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className={cn(
                  "h-3.5 w-3.5 text-ink-muted transition-transform",
                  showSources && "rotate-180",
                )}
              >
                <path d="m6 9 6 6 6-6" />
              </svg>
            </button>
          ) : null}
          {message.createdAt ? (
            <Tooltip
              content={describeAttribution(message, run) || formatTimestamp(message.createdAt)}
              heading={formatTimestamp(message.createdAt)}
            >
              <span
                tabIndex={0}
                className="ml-1 rounded-pill px-1 text-[12px] text-ink-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
              >
                {formatTime(message.createdAt)}
              </span>
            </Tooltip>
          ) : null}
        </div>

        {showSources && sources.length > 0 ? (
          <div ref={sourcesRef} className="mt-2 scroll-mb-4">
            <SourcesPanel sources={sources} />
          </div>
        ) : null}
      </div>
    </li>
  )
}

/** "10:13" — the full stamp lives in the tooltip. */
function formatTime(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })
}
