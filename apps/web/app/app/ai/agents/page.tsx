"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  Skeleton,
  TextArea,
  cn,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch, apiFetchRaw, problemOf, type Problem } from "@/lib/api-client"
import { useWax } from "@/lib/use-wax"
import { useWorkspaceAccess } from "@/lib/use-me"
import { Card, CardHeader, Icon, Monogram, PageHeader } from "@/components/page"
import { WaxNotice, WaxProblem } from "@/components/wax-notice"
import type { WorkflowCatalogue } from "../../automation/types"
import {
  aiAgentToolLabel,
  canEnableAiAgent,
  describeAiAgentRun,
  describeAiAgentTrigger,
  formatAiAgentTimestamp,
  AI_AGENT_RUN_STATUS_LABELS,
  AI_AGENT_RUN_STATUS_TONES,
  AI_AGENT_STATUS_LABELS,
  AI_AGENT_STATUS_TONES,
  type AiAgent,
  type AiAgentRun,
  type AiAgentRunsResponse,
  type AiAgentsResponse,
} from "./types"

/**
 * AI agents (spec 36, P0).
 *
 * What an operator needs from this page: which agents exist, what each
 * one is allowed to do, whether it is on, and what its runs cost. Every
 * control is a convenience — the server refuses a viewer's enable, runs
 * the agent as its owner with that owner's live role, and routes every
 * proposed change through the approval queue. The page's job is to be
 * honest about all three.
 */

const AGENT_ICON = (
  <>
    <rect x="4" y="7" width="16" height="12" rx="4" />
    <path d="M12 3v4M9 12.5h.01M15 12.5h.01M9.5 16h5" />
  </>
)

export default function AiAgentsPage() {
  const [agents, setAgents] = useState<AiAgent[]>([])
  const [catalogue, setCatalogue] = useState<WorkflowCatalogue | null>(null)
  const [runs, setRuns] = useState<AiAgentRun[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [problem, setProblem] = useState<Problem | null>(null)
  const [runTarget, setRunTarget] = useState<AiAgent | null>(null)
  const [task, setTask] = useState("")
  const [working, setWorking] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await apiFetchRaw<AiAgentsResponse>("/api/v1/ai/agents?limit=50")
      setAgents(res.data)
      setSelectedId((current) =>
        current !== null && res.data.some((agent) => agent.id === current)
          ? current
          : (res.data[0]?.id ?? null),
      )
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load your AI agents.")
    } finally {
      setLoading(false)
    }
  }, [])

  // Agents wait for the same events as automations, under the same names.
  useEffect(() => {
    apiFetch<WorkflowCatalogue>("/api/v1/automation/catalogue")
      .then(setCatalogue)
      .catch(() => {
        // Only for the names of the triggers; the page works without it.
      })
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const loadRuns = useCallback(async (agentId: string) => {
    try {
      const res = await apiFetchRaw<AiAgentRunsResponse>(
        `/api/v1/ai/agents/${agentId}/runs?limit=20`,
      )
      setRuns(res.data)
    } catch {
      // The run history is secondary: a failure here must not blank the
      // page the operator came for.
      setRuns([])
    }
  }, [])

  useEffect(() => {
    if (selectedId === null) {
      setRuns([])
      return
    }
    void loadRuns(selectedId)
  }, [selectedId, loadRuns])

  const selected = useMemo(
    () => agents.find((agent) => agent.id === selectedId) ?? null,
    [agents, selectedId],
  )

  const toggleStatus = async (agent: AiAgent) => {
    setWorking(true)
    setProblem(null)
    try {
      await apiFetch(`/api/v1/ai/agents/${agent.id}/status`, {
        method: "POST",
        body: { status: agent.status === "enabled" ? "disabled" : "enabled" },
      })
      await load()
    } catch (err) {
      setProblem(problemOf(err, "Could not switch that agent on or off."))
    } finally {
      setWorking(false)
    }
  }

  const submitRun = async () => {
    if (runTarget === null) return
    setWorking(true)
    setProblem(null)
    try {
      await apiFetch(`/api/v1/ai/agents/${runTarget.id}/run`, {
        method: "POST",
        body: task.trim() === "" ? {} : { input: task.trim() },
      })
      setNotice(
        `Queued a run for ${runTarget.name}. Anything it wants to change will appear in AI approvals.`,
      )
      setRunTarget(null)
      setTask("")
      await loadRuns(runTarget.id)
    } catch (err) {
      setProblem(problemOf(err, "Could not start that run."))
    } finally {
      setWorking(false)
    }
  }

  const header = (
    <PageHeader
      eyebrow="Automate & AI"
      title="AI agents"
      count={loading || error !== null ? null : agents.length}
      description={
        <>
          An agent reads with its owner&apos;s permissions and can only propose changes — a person
          approves them in{" "}
          <Link
            className="font-semibold text-ink-primary underline underline-offset-2 hover:no-underline"
            href="/app/ai/governance"
          >
            AI approvals
          </Link>
          .
        </>
      }
    />
  )

  if (error !== null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        {header}
        <Card>
          <ErrorState message={error} onRetry={() => void load()} />
        </Card>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-[1440px]">
      {header}

      {notice !== null ? (
        <p
          role="status"
          className="mb-4 flex items-center gap-3 rounded-[16px] bg-surface-1 px-4 py-3 text-sm text-ink-secondary shadow-card"
        >
          <span
            aria-hidden="true"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-volt text-volt-ink"
          >
            <Icon className="h-3.5 w-3.5">
              <path d="M20 6 9 17l-5-5" />
            </Icon>
          </span>
          {notice}
        </p>
      ) : null}
      {problem !== null && runTarget === null ? (
        <WaxProblem problem={problem} className="mb-4" />
      ) : null}
      <WaxNotice text="Agents cannot run until it is connected. You can still read what they did." />

      {loading ? (
        <div
          className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]"
          aria-busy="true"
          aria-label="Loading AI agents"
        >
          <Skeleton className="h-[320px] w-full rounded-card" />
          <Skeleton className="h-[420px] w-full rounded-card" />
        </div>
      ) : agents.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Icon className="h-6 w-6">{AGENT_ICON}</Icon>}
            title="No agents yet"
            description="An agent is a set of instructions, a few things it may look up, and a budget. For now, agents are added through the API and switched on here."
          />
        </Card>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
          <Card className="p-3 md:p-3">
            <p className="px-3 pb-2 pt-2 text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
              Agents
            </p>
            <ul className="flex flex-col gap-1" aria-label="AI agents">
              {agents.map((agent) => {
                const active = agent.id === selectedId
                return (
                  <li key={agent.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(agent.id)}
                      aria-current={active}
                      className={cn(
                        "flex w-full items-center gap-3 rounded-[18px] p-3 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong",
                        active ? "bg-surface-2" : "hover:bg-surface-2",
                      )}
                    >
                      <Monogram name={agent.name} size="md" />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <span className="truncate font-semibold text-ink-primary">
                            {agent.name}
                          </span>
                          <Badge tone={AI_AGENT_STATUS_TONES[agent.status] ?? "secondary"}>
                            {AI_AGENT_STATUS_LABELS[agent.status] ?? agent.status}
                          </Badge>
                        </span>
                        <span className="mt-0.5 block truncate text-[12px] text-ink-muted">
                          {describeAiAgentTrigger(agent, catalogue)} · last run{" "}
                          {formatAiAgentTimestamp(agent.lastRunAt)}
                        </span>
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </Card>

          {selected === null ? (
            <Card>
              <EmptyState title="Pick an agent" description="Select one to see what it may do." />
            </Card>
          ) : (
            <AiAgentDetail
              catalogue={catalogue}
              agent={selected}
              runs={runs}
              working={working}
              onToggle={() => void toggleStatus(selected)}
              onRun={() => {
                setTask("")
                setProblem(null)
                setRunTarget(selected)
              }}
            />
          )}
        </div>
      )}

      <Dialog
        open={runTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRunTarget(null)
        }}
        title={runTarget === null ? "Run this agent" : `Run ${runTarget.name}`}
        description="The run happens in the background, as the agent's owner. It can read what they can read, and anything it wants to change goes to AI approvals first."
      >
        <div className="flex flex-col gap-3">
          <Field
            label="Task for this run"
            htmlFor="ai-agent-task"
            hint="Optional. Leave it empty to run the agent's standing instructions."
          >
            <TextArea
              id="ai-agent-task"
              value={task}
              onChange={(e) => setTask(e.target.value)}
              placeholder="e.g. Check the people added this week."
            />
          </Field>
          {problem !== null ? <WaxProblem problem={problem} /> : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setRunTarget(null)} disabled={working}>
              Cancel
            </Button>
            <Button onClick={() => void submitRun()} disabled={working}>
              Queue the run
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  )
}

function AiAgentDetail({
  agent,
  catalogue,
  runs,
  working,
  onToggle,
  onRun,
}: {
  agent: AiAgent
  catalogue: WorkflowCatalogue | null
  runs: AiAgentRun[]
  working: boolean
  onToggle: () => void
  onRun: () => void
}) {
  const access = useWorkspaceAccess()
  // The model is installation configuration: system admins only (the API
  // returns it as null for everyone else).
  const isSystemAdmin = access.isSystemAdmin
  // Turning an agent on/off and queueing a run both need run_ai.
  const canRunAi = access.can("run_ai")
  const { notSetUp } = useWax()
  const canRunNow = canRunAi && !notSetUp
  const tools = Array.isArray(agent.tools) ? agent.tools : []
  const budget = [
    { label: "Steps", value: agent.maxSteps },
    { label: "Tool calls", value: agent.maxToolCalls },
    { label: "Tokens", value: agent.maxTotalTokens },
  ]
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Card aria-labelledby="agent-title">
        {/* On a phone the buttons get a row of their own: next to them, the name had no room. */}
        <header className="flex flex-col gap-4 sm:flex-row sm:items-start">
          <Monogram name={agent.name} size="lg" />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2
                id="agent-title"
                className="min-w-0 break-words text-[24px] font-semibold tracking-[-0.02em] text-ink-primary"
              >
                {agent.name}
              </h2>
              <Badge tone={AI_AGENT_STATUS_TONES[agent.status] ?? "secondary"}>
                {AI_AGENT_STATUS_LABELS[agent.status] ?? agent.status}
              </Badge>
            </div>
            <p className="mt-1 text-sm text-ink-secondary">
              {describeAiAgentTrigger(agent, catalogue)}
              {agent.model == null || agent.model === "" || !isSystemAdmin
                ? ""
                : ` · ${agent.model}`}
            </p>
          </div>
          {canRunAi ? (
            <div className="flex shrink-0 gap-2">
              <Button variant="outline" size="lg" onClick={onToggle} disabled={working}>
                {agent.status === "enabled" ? "Turn off" : "Turn on"}
              </Button>
              {canRunNow ? (
                <Button size="lg" onClick={onRun} disabled={working}>
                  <Icon className="h-4 w-4">
                    <path d="M7 4.5v15l12-7.5z" />
                  </Icon>
                  Run
                </Button>
              ) : null}
            </div>
          ) : null}
        </header>

        {agent.status === "disabled" && !canEnableAiAgent(agent) ? (
          <p className="mt-4 rounded-[16px] bg-warn-soft px-4 py-3 text-sm text-warn">
            This agent has no owner, so it has nobody to inherit permissions from and cannot be
            turned on.
          </p>
        ) : null}

        <div className="mt-6 grid gap-4 md:grid-cols-2">
          <div className="rounded-[16px] bg-surface-2 p-4">
            <h3 className="text-[13px] font-semibold text-ink-primary">Instructions</h3>
            <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-ink-secondary">
              {agent.instructions}
            </p>
          </div>
          <div className="flex flex-col gap-4">
            <div className="rounded-[16px] bg-surface-2 p-4">
              <h3 className="text-[13px] font-semibold text-ink-primary">What it may do</h3>
              <ul className="mt-2 flex flex-wrap gap-1.5">
                {tools.length === 0 ? (
                  <li className="text-sm text-ink-muted">
                    None. It works only with what you tell it.
                  </li>
                ) : (
                  tools.map((tool) => (
                    <li key={tool}>
                      <Badge
                        tone={tool === "crm_propose_change" ? "warning" : "outline"}
                        className="normal-case"
                      >
                        {aiAgentToolLabel(tool)}
                      </Badge>
                    </li>
                  ))
                )}
              </ul>
            </div>
            <div className="rounded-[16px] bg-surface-2 p-4">
              <h3 className="text-[13px] font-semibold text-ink-primary">Budget per run</h3>
              <dl className="mt-3 grid grid-cols-3 gap-3">
                {budget.map((item) => (
                  <div key={item.label}>
                    <dt className="text-[12px] text-ink-muted">{item.label}</dt>
                    <dd className="mt-0.5 text-[24px] font-light leading-none tracking-[-0.03em] text-ink-primary">
                      {item.value.toLocaleString()}
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="mt-3 text-[12px] text-ink-muted">
                A run that hits a ceiling stops and says so.
              </p>
            </div>
          </div>
        </div>
      </Card>

      <Card aria-labelledby="agent-runs-title">
        <CardHeader
          id="agent-runs-title"
          title="Recent runs"
          subtitle="Anything a run proposes waits in AI approvals."
        />
        {runs.length === 0 ? (
          <p className="rounded-[16px] bg-surface-2 px-4 py-3 text-sm text-ink-muted">
            {canRunNow
              ? "No runs yet. Press Run to try it. Nothing it proposes is applied without approval."
              : "No runs yet."}
          </p>
        ) : (
          <ul className="flex flex-col" aria-label="Recent runs">
            {runs.map((run) => (
              <li
                key={run.id}
                className="border-b border-border py-3 text-sm first:pt-0 last:border-0 last:pb-0"
              >
                <span className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-ink-primary">
                    {formatAiAgentTimestamp(run.createdAt)}
                  </span>
                  <Badge
                    tone={AI_AGENT_RUN_STATUS_TONES[run.status] ?? "secondary"}
                    className="normal-case"
                  >
                    {AI_AGENT_RUN_STATUS_LABELS[run.status] ?? run.status}
                  </Badge>
                </span>
                <span className="mt-1 block text-[12px] tabular-nums text-ink-muted">
                  {describeAiAgentRun(run)}
                </span>
                {run.summary === null ? null : (
                  <p className="mt-1.5 text-sm text-ink-secondary">{run.summary}</p>
                )}
                {run.error === null ? null : (
                  <p className="mt-1.5 text-sm font-medium text-bad">{run.error}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}
