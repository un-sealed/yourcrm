"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useQuery } from "@tanstack/react-query"
import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  Select,
  Skeleton,
  TextArea,
  cn,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch, apiFetchRaw } from "@/lib/api-client"
import { useWorkspaceAccess } from "@/lib/use-me"
import type { PermissionAction } from "@/lib/workspace-access"
import { Card, Icon, PAGE_ICONS, PageHeader } from "@/components/page"
import type { AiAgentsResponse } from "../agents/types"
import { hrefForHit } from "../../search/types"
import {
  aiDiffRows,
  aiLabel,
  aiWords,
  canDecide,
  canRevert,
  describeAiProposer,
  describeAiRequest,
  formatAiTimestamp,
  AI_ACTION_LABELS,
  AI_POLICY_LABELS,
  AI_STATUS_LABELS,
  AI_STATUS_TONES,
  type AiActionRequest,
  type AiActionRequestsResponse,
  type AiDiffRow,
} from "./types"

/**
 * AI approval queue (spec 38, P0).
 *
 * The page a human uses to stay in control of AI: what is waiting, what
 * exactly it would change, and approve or reject with a reason. Applied
 * actions stay visible so they can be undone.
 *
 * Every control here is a convenience. The server refuses self-approval,
 * refuses an approver who could not make the change by hand, and applies
 * exactly once — this page only has to be honest about what it is asking.
 */

const STATUS_OPTIONS = [
  ...["pending", "applied", "rejected", "approved", "reverted", "expired"].map((value) => ({
    value,
    label: AI_STATUS_LABELS[value] ?? value,
  })),
  { value: "", label: "Everything" },
]

const ACTION_ICONS: Record<string, React.ReactNode> = {
  create: PAGE_ICONS.plus,
  update: PAGE_ICONS.edit,
  delete: PAGE_ICONS.trash,
  send_external: PAGE_ICONS.mail,
}

/**
 * What a person needs to do each proposed action by hand — mirrors
 * `AI_ACTION_PERMISSIONS` in the ai-governance module. Approving or undoing
 * needs it; rejecting only needs queue access.
 */
const ACTION_PERMISSIONS: Record<string, PermissionAction> = {
  create: "create",
  update: "update",
  delete: "delete",
  send_external: "send_external",
}

type PendingDecision = { request: AiActionRequest; decision: "approve" | "reject" | "revert" }

/** Names of the agents that proposed something. Without them the cards say "An AI agent". */
function useAgentNames(needed: boolean): Record<string, string> {
  const agents = useQuery({
    queryKey: ["ai-agent-names"],
    queryFn: ({ signal }) =>
      apiFetchRaw<AiAgentsResponse>("/api/v1/ai/agents?limit=50", { signal }),
    enabled: needed,
  })
  return Object.fromEntries((agents.data?.data ?? []).map((agent) => [agent.id, agent.name]))
}

export default function AiGovernancePage() {
  const [rows, setRows] = useState<AiActionRequest[]>([])
  const [status, setStatus] = useState("pending")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [decision, setDecision] = useState<PendingDecision | null>(null)
  const [reason, setReason] = useState("")
  const [working, setWorking] = useState(false)
  const agentNames = useAgentNames(rows.some((row) => row.agentId !== null))

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({ limit: "25" })
      if (status !== "") qs.set("status", status)
      const res = await apiFetchRaw<AiActionRequestsResponse>(
        `/api/v1/ai/governance/requests?${qs.toString()}`,
      )
      setRows(res.data)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load the AI approval queue.")
    } finally {
      setLoading(false)
    }
  }, [status])

  useEffect(() => {
    void load()
  }, [load])

  const openDecision = (request: AiActionRequest, kind: PendingDecision["decision"]) => {
    setReason("")
    setActionError(null)
    setDecision({ request, decision: kind })
  }

  const submitDecision = async () => {
    if (decision === null) return
    if (decision.decision === "reject" && reason.trim() === "") {
      setActionError("Say why you are rejecting it. The proposer will see this.")
      return
    }
    setWorking(true)
    setActionError(null)
    try {
      await apiFetch(`/api/v1/ai/governance/requests/${decision.request.id}/${decision.decision}`, {
        method: "POST",
        body: reason.trim() === "" ? {} : { reason: reason.trim() },
      })
      setDecision(null)
      setReason("")
      await load()
    } catch (err) {
      setActionError(err instanceof ApiError ? err.message : "Could not record that decision.")
    } finally {
      setWorking(false)
    }
  }

  const header = (
    <PageHeader
      eyebrow="Automate & AI"
      title="AI approvals"
      count={loading || error !== null ? null : rows.length}
      description="What an AI wants to change waits here until a person approves it, unless your workspace allows it without asking."
      actions={
        <Select
          className="h-11 w-[15rem] rounded-pill"
          aria-label="Filter by status"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value)
          }}
          options={STATUS_OPTIONS}
        />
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

      {actionError !== null && decision === null ? (
        <p
          role="alert"
          className="mb-4 rounded-[16px] bg-bad-soft px-4 py-3 text-sm font-medium text-bad"
        >
          {actionError}
        </p>
      ) : null}

      {loading ? (
        <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading AI approvals">
          <Skeleton className="h-[260px] w-full rounded-card" />
          <Skeleton className="h-[260px] w-full rounded-card" />
        </div>
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={
              <Icon className="h-6 w-6">
                <path d="M20 6 9 17l-5-5" />
              </Icon>
            }
            title="Nothing is waiting for you"
            description={
              status === "pending"
                ? "When an AI agent proposes a change, it appears here before anything happens."
                : "No AI actions match that filter."
            }
          />
        </Card>
      ) : (
        <ul className="flex flex-col gap-4" aria-label="Proposed AI actions">
          {rows.map((row) => (
            <li key={row.id}>
              <AiRequestCard
                request={row}
                agentNames={agentNames}
                working={working}
                onDecide={openDecision}
              />
            </li>
          ))}
        </ul>
      )}

      <Dialog
        open={decision !== null}
        onOpenChange={(open) => {
          if (!open) setDecision(null)
        }}
        title={
          decision?.decision === "approve"
            ? "Approve and apply this change?"
            : decision?.decision === "reject"
              ? "Reject this proposal?"
              : "Undo this AI change?"
        }
        description={
          decision === null
            ? undefined
            : decision.decision === "approve"
              ? "It will be applied immediately, with your name on it, using your permissions and the proposer's."
              : decision.decision === "reject"
                ? "The proposer sees your reason. Nothing is applied."
                : "The values from before the change are put back, with your name on it."
        }
      >
        <div className="flex flex-col gap-3">
          <Field
            label="Reason"
            htmlFor="ai-decision-reason"
            required={decision?.decision === "reject"}
            hint={
              decision?.decision === "reject"
                ? "Required, so that the proposer knows what was wrong."
                : "Optional. It is kept with the change."
            }
          >
            <TextArea
              id="ai-decision-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="What did you check?"
            />
          </Field>
          {actionError !== null ? (
            <p
              role="alert"
              className="rounded-[16px] bg-bad-soft px-4 py-3 text-sm font-medium text-bad"
            >
              {actionError}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setDecision(null)} disabled={working}>
              Cancel
            </Button>
            <Button
              variant={decision?.decision === "approve" ? "default" : "destructive"}
              onClick={() => void submitDecision()}
              disabled={working}
            >
              {decision?.decision === "approve"
                ? "Approve and apply"
                : decision?.decision === "reject"
                  ? "Reject"
                  : "Undo"}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  )
}

/** One proposed AI action: what it is, why, exactly what changes, and the decision. */
function AiRequestCard({
  request,
  agentNames,
  working,
  onDecide,
}: {
  request: AiActionRequest
  agentNames: Record<string, string>
  working: boolean
  onDecide: (request: AiActionRequest, decision: "approve" | "reject" | "revert") => void
}) {
  const rows = aiDiffRows(request.before, request.after)
  const titleId = `ai-request-${request.id}`
  const access = useWorkspaceAccess()
  // The server refuses an approver (or undoer) who could not make the change
  // by hand; unknown action types are left to the server to judge.
  const needed = ACTION_PERMISSIONS[request.action]
  const mayActByHand = access.ready && (needed === undefined || access.can(needed))
  const decidable = canDecide(request)
  const revertable = canRevert(request) && mayActByHand
  const recordHref =
    request.recordId === null
      ? null
      : hrefForHit({ objectType: request.objectType, recordId: request.recordId })
  const facts = [
    { label: "Proposed", value: formatAiTimestamp(request.createdAt) },
    { label: "Rule", value: AI_POLICY_LABELS[request.policyMode] ?? aiLabel(request.policyMode) },
    ...(request.expiresAt === null
      ? []
      : [{ label: "Expires", value: formatAiTimestamp(request.expiresAt) }]),
    ...(request.appliedAt === null
      ? []
      : [{ label: "Applied", value: formatAiTimestamp(request.appliedAt) }]),
  ]

  return (
    <Card as="article" aria-labelledby={titleId} className="flex flex-col gap-5">
      <header className="flex flex-wrap items-start gap-4">
        <span
          aria-hidden="true"
          className={cn(
            "flex h-11 w-11 shrink-0 items-center justify-center rounded-full",
            decidable ? "bg-volt text-volt-ink" : "bg-surface-2 text-ink-primary",
          )}
        >
          <Icon className="h-[18px] w-[18px]">
            {ACTION_ICONS[request.action] ?? PAGE_ICONS.edit}
          </Icon>
        </span>
        {/* The basis sends the status to its own line on a phone, so that the heading has room. */}
        <div className="min-w-0 flex-1 basis-[200px]">
          <p className="text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
            {AI_ACTION_LABELS[request.action] ?? aiLabel(request.action)}{" "}
            {aiWords(request.objectType)}
          </p>
          <h2 id={titleId} className="mt-1 break-words text-[17px] font-semibold text-ink-primary">
            {describeAiRequest(request)}
          </h2>
          <p className="mt-0.5 text-[13px] text-ink-muted">
            {describeAiProposer(request, agentNames)}
            {recordHref === null ? null : (
              <>
                {" · "}
                <Link
                  href={recordHref}
                  className="font-semibold text-ink-secondary underline underline-offset-2 hover:no-underline"
                >
                  Open the {aiWords(request.objectType)}
                </Link>
              </>
            )}
            {/* The run is how a system admin finds the work in the server log. */}
            {access.isSystemAdmin && request.runId !== null ? ` · run ${request.runId}` : ""}
          </p>
        </div>
        <Badge tone={AI_STATUS_TONES[request.status] ?? "secondary"} className="normal-case">
          {AI_STATUS_LABELS[request.status] ?? aiLabel(request.status)}
        </Badge>
      </header>

      {request.rationale === null ? null : (
        <p className="rounded-[16px] bg-surface-2 px-4 py-3 text-sm text-ink-secondary">
          <span className="font-semibold text-ink-primary">Why: </span>
          {request.rationale}
        </p>
      )}

      <div>
        <h3 className="mb-2.5 text-[13px] font-semibold text-ink-primary">What would change</h3>
        {rows.length === 0 ? (
          <p className="rounded-[16px] bg-surface-2 px-4 py-3 text-sm text-ink-muted">
            This proposal does not say which fields would change.
          </p>
        ) : (
          <AiDiffTable rows={rows} />
        )}
      </div>

      <dl className="flex flex-wrap gap-x-8 gap-y-3">
        {facts.map((fact) => (
          <div key={fact.label} className="min-w-0">
            <dt className="text-[12px] text-ink-muted">{fact.label}</dt>
            <dd className="mt-0.5 text-sm font-medium text-ink-primary">{fact.value}</dd>
          </div>
        ))}
      </dl>

      {request.applyError === null ? null : (
        <p
          role="alert"
          className="rounded-[16px] bg-bad-soft px-4 py-3 text-sm font-medium text-bad"
        >
          The change could not be applied: {request.applyError}
        </p>
      )}

      {decidable || revertable ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
          {decidable ? (
            <>
              {mayActByHand ? (
                <Button size="lg" disabled={working} onClick={() => onDecide(request, "approve")}>
                  <Icon className="h-4 w-4">
                    <path d="M20 6 9 17l-5-5" />
                  </Icon>
                  Approve and apply
                </Button>
              ) : null}
              <Button
                size="lg"
                variant="outline"
                disabled={working}
                onClick={() => onDecide(request, "reject")}
              >
                Reject
              </Button>
            </>
          ) : null}
          {revertable ? (
            <Button
              size="lg"
              variant="outline"
              disabled={working}
              onClick={() => onDecide(request, "revert")}
              className="text-bad hover:bg-bad-soft"
            >
              Undo this change
            </Button>
          ) : null}
        </div>
      ) : null}
    </Card>
  )
}

/**
 * What would change, field by field. Both values must be readable in full
 * before anybody approves, so nothing is cut off or scrolls sideways: on a
 * phone the values stand below each other, each with its own label.
 *
 * The roles repeat what the elements mean already, because browsers stop
 * treating a table as a table once its rows are laid out as blocks.
 */
function AiDiffTable({ rows }: { rows: AiDiffRow[] }) {
  const value = "whitespace-pre-wrap [overflow-wrap:anywhere]"
  const phoneLabel = "mb-0.5 block text-[12px] text-ink-muted sm:hidden"
  return (
    <div className="overflow-hidden rounded-[16px] ring-1 ring-inset ring-border">
      <table role="table" className="block w-full text-sm sm:table sm:table-fixed">
        <caption className="sr-only">Proposed changes, field by field</caption>
        <thead role="rowgroup" className="hidden sm:table-header-group">
          <tr
            role="row"
            className="bg-surface-2 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-muted"
          >
            <th role="columnheader" scope="col" className="w-[26%] px-4 py-2.5 font-semibold">
              Field
            </th>
            <th role="columnheader" scope="col" className="px-4 py-2.5 font-semibold">
              Now
            </th>
            <th role="columnheader" scope="col" className="px-4 py-2.5 font-semibold">
              Proposed
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup" className="block sm:table-row-group">
          {rows.map((row) => (
            <tr
              key={row.field}
              role="row"
              className="block border-t border-border p-4 first:border-t-0 sm:table-row sm:p-0 sm:align-top sm:first:border-t"
            >
              <th
                role="rowheader"
                scope="row"
                className="block text-left font-semibold text-ink-primary [overflow-wrap:anywhere] sm:table-cell sm:px-4 sm:py-3 sm:font-medium sm:text-ink-secondary"
              >
                {aiLabel(row.field)}
              </th>
              <td role="cell" className="mt-2 block sm:table-cell sm:px-4 sm:py-3">
                <span className={phoneLabel}>Now</span>
                <span
                  className={cn(
                    value,
                    "text-ink-muted",
                    row.changed && row.before !== "—" && "line-through decoration-ink-muted/60",
                  )}
                >
                  {row.before}
                </span>
              </td>
              <td role="cell" className="mt-2 block sm:table-cell sm:px-4 sm:py-3">
                <span className={phoneLabel}>Proposed</span>
                <span
                  className={cn(
                    value,
                    row.changed
                      ? "rounded-[8px] bg-volt box-decoration-clone px-1.5 py-0.5 font-semibold text-volt-ink"
                      : "text-ink-muted",
                  )}
                >
                  {row.after}
                </span>
                {row.changed ? <span className="sr-only"> (changed)</span> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
