"use client"

import { useCallback, useEffect, useState } from "react"
import { useParams, useRouter } from "next/navigation"
import {
  Badge,
  Button,
  Checkbox,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Field,
  RecordHeader,
  Select,
  Skeleton,
  Tabs,
  TextArea,
  TextField,
  Timeline,
  toast,
} from "@unsealed-crm/ui"
import { ApiError, apiFetch } from "@/lib/api-client"
import {
  BackLink,
  Card,
  CardHeader,
  DetailGrid,
  PAGE_ICONS,
  PropertyList,
  QuickAction,
  RecordHero,
} from "@/components/page"
import { RecordFiles } from "@/components/files/record-files"
import {
  priorityTone,
  statusTone,
  SUPPORT_TICKET_CHANNEL_OPTIONS,
  SUPPORT_TICKET_NEXT_STATUSES,
  SUPPORT_TICKET_PRIORITY_OPTIONS,
  type SupportTicketDetail,
} from "../types"
import { useWorkspaceAccess } from "@/lib/use-me"

/**
 * Ticket detail: header with status-transition actions, tabbed overview
 * (edit) / comments (thread + compose) / activity, delete. Status only ever
 * changes through `POST /:id/status` (never the generic PATCH used for the
 * Overview form) — see `packages/crm/src/support/service.ts` for why.
 */
export default function TicketDetailPage() {
  const access = useWorkspaceAccess()
  const canUpdate = access.can("update")
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const id = params.id
  const [ticket, setTicket] = useState<SupportTicketDetail | null>(null)
  const [tab, setTab] = useState("overview")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [subject, setSubject] = useState("")
  const [description, setDescription] = useState("")
  const [priority, setPriority] = useState("normal")
  const [channel, setChannel] = useState("manual")
  const [assigneeId, setAssigneeId] = useState("")
  const [saving, setSaving] = useState(false)
  const [transitioning, setTransitioning] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [commentBody, setCommentBody] = useState("")
  const [commentInternal, setCommentInternal] = useState(false)
  const [postingComment, setPostingComment] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await apiFetch<SupportTicketDetail>(`/api/v1/tickets/${id}`)
      setTicket(data)
      setSubject(data.subject)
      setDescription(data.description ?? "")
      setPriority(data.priority)
      setChannel(data.channel)
      setAssigneeId(data.assigneeId ?? "")
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load this ticket.")
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setSaving(true)
    try {
      await apiFetch<SupportTicketDetail>(`/api/v1/tickets/${id}`, {
        method: "PATCH",
        body: {
          subject: subject.trim(),
          description: description.trim() === "" ? null : description.trim(),
          priority,
          channel,
          assigneeId: assigneeId.trim() === "" ? null : assigneeId.trim(),
        },
      })
      await load()
      toast({ title: "Ticket updated" })
    } catch (err) {
      toast({
        title: "Update failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setSaving(false)
    }
  }

  const doTransition = async (status: string) => {
    setTransitioning(true)
    try {
      await apiFetch<SupportTicketDetail>(`/api/v1/tickets/${id}/status`, {
        method: "POST",
        body: { status },
      })
      await load()
      toast({ title: `Ticket marked ${status}` })
    } catch (err) {
      toast({
        title: "That transition isn't allowed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setTransitioning(false)
    }
  }

  const postComment = async (e: React.FormEvent) => {
    e.preventDefault()
    if (commentBody.trim() === "") return
    setPostingComment(true)
    try {
      await apiFetch(`/api/v1/tickets/${id}/comments`, {
        method: "POST",
        body: { body: commentBody.trim(), isInternal: commentInternal },
      })
      setCommentBody("")
      setCommentInternal(false)
      await load()
    } catch (err) {
      toast({
        title: "Could not post comment",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setPostingComment(false)
    }
  }

  const remove = async () => {
    try {
      await apiFetch(`/api/v1/tickets/${id}`, { method: "DELETE" })
      toast({ title: "Ticket deleted", description: "It can be restored from trash." })
      router.push("/app/tickets")
    } catch (err) {
      toast({
        title: "Delete failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    }
  }

  if (loading) {
    return (
      <div
        className="mx-auto flex max-w-[1440px] flex-col gap-4"
        aria-busy="true"
        aria-label="Loading ticket"
      >
        <Skeleton className="h-8 w-28 rounded-pill" />
        <Skeleton className="h-[220px] w-full rounded-card" />
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <Skeleton className="h-[360px] rounded-card" />
          <Skeleton className="h-[360px] rounded-card" />
        </div>
      </div>
    )
  }

  if (error !== null || ticket === null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        <BackLink href="/app/tickets" label="Tickets" className="mb-4" />
        <Card>
          <ErrorState
            message={error ?? "This ticket does not exist."}
            onRetry={() => void load()}
          />
        </Card>
      </div>
    )
  }

  const nextStatuses = SUPPORT_TICKET_NEXT_STATUSES[ticket.status] ?? []

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/tickets" label="Tickets" className="mb-4" />

      <RecordHero
        name={ticket.subject}
        actions={
          <>
            {canUpdate ? (
              <QuickAction
                label="Comment"
                icon={PAGE_ICONS.chat}
                onClick={() => setTab("comments")}
              />
            ) : null}
            <span className="ml-auto" />
            {access.can("delete") ? (
              <QuickAction
                label="Delete"
                icon={PAGE_ICONS.trash}
                tone="danger"
                onClick={() => setConfirmDelete(true)}
              />
            ) : null}
          </>
        }
      >
        <RecordHeader
          title={ticket.subject}
          subtitle={
            <span className="capitalize">{`${ticket.channel} · priority ${ticket.priority}`}</span>
          }
          status={{ label: ticket.status, tone: statusTone(ticket.status) }}
          owner={undefined}
          actions={
            canUpdate && nextStatuses.length > 0 ? (
              <>
                {nextStatuses.map((status) => (
                  <Button
                    key={status}
                    variant="outline"
                    size="sm"
                    onClick={() => void doTransition(status)}
                    disabled={transitioning}
                  >
                    {transitioning ? "Updating…" : `Mark ${status}`}
                  </Button>
                ))}
              </>
            ) : null
          }
        />
      </RecordHero>

      <DetailGrid
        main={
          <Card>
            <Tabs
              value={tab}
              onValueChange={setTab}
              ariaLabel="Ticket sections"
              items={[
                {
                  value: "overview",
                  label: "Overview",
                  content: (
                    <section aria-label="Edit ticket" className="pt-1">
                      <form onSubmit={save} className="flex flex-col gap-4">
                        <Field label="Subject" htmlFor="ticket-subject">
                          <TextField
                            id="ticket-subject"
                            value={subject}
                            onChange={(e) => setSubject(e.currentTarget.value)}
                          />
                        </Field>
                        <Field label="Description" htmlFor="ticket-description">
                          <TextArea
                            id="ticket-description"
                            rows={6}
                            value={description}
                            onChange={(e) => setDescription(e.currentTarget.value)}
                          />
                        </Field>
                        <div className="grid gap-4 sm:grid-cols-2">
                          <Field label="Priority" htmlFor="ticket-priority">
                            <Select
                              id="ticket-priority"
                              value={priority}
                              onChange={(e) => setPriority(e.currentTarget.value)}
                              options={SUPPORT_TICKET_PRIORITY_OPTIONS}
                            />
                          </Field>
                          <Field label="Channel" htmlFor="ticket-channel">
                            <Select
                              id="ticket-channel"
                              value={channel}
                              onChange={(e) => setChannel(e.currentTarget.value)}
                              options={SUPPORT_TICKET_CHANNEL_OPTIONS}
                            />
                          </Field>
                        </div>
                        <Field label="Assignee (user id)" htmlFor="ticket-assignee">
                          <TextField
                            id="ticket-assignee"
                            value={assigneeId}
                            onChange={(e) => setAssigneeId(e.currentTarget.value)}
                            placeholder="Unassigned"
                          />
                        </Field>
                        <div>
                          <Button
                            type="submit"
                            disabled={saving || !canUpdate}
                            title={access.reason("update") ?? undefined}
                          >
                            {saving ? "Saving…" : "Save changes"}
                          </Button>
                        </div>
                      </form>
                    </section>
                  ),
                },
                {
                  value: "comments",
                  label: `Comments (${ticket.comments.length})`,
                  content: (
                    <div className="flex flex-col gap-4 pt-2">
                      {ticket.comments.length === 0 ? (
                        <EmptyState
                          title="No comments yet"
                          description="Reply to the requester or leave an internal note for the team."
                        />
                      ) : (
                        <Timeline
                          items={ticket.comments.map((comment) => ({
                            id: comment.id,
                            actor: comment.isInternal ? "Internal note" : "Reply",
                            timestamp: new Date(comment.createdAt).toLocaleString(),
                            dateTime: comment.createdAt,
                            body: (
                              <div className="flex flex-col gap-1.5">
                                {comment.isInternal ? (
                                  <Badge tone="warning" className="w-fit">
                                    Internal — staff only
                                  </Badge>
                                ) : null}
                                <p className="whitespace-pre-wrap text-ink-primary">
                                  {comment.body}
                                </p>
                              </div>
                            ),
                          }))}
                        />
                      )}
                      {canUpdate ? (
                        <form
                          onSubmit={postComment}
                          className="flex flex-col gap-3 rounded-[16px] bg-surface-2 p-4"
                        >
                          <Field label="Add a comment" htmlFor="ticket-comment-body">
                            <TextArea
                              id="ticket-comment-body"
                              value={commentBody}
                              onChange={(e) => setCommentBody(e.currentTarget.value)}
                              placeholder="Reply to the requester, or check Internal to leave a staff-only note…"
                            />
                          </Field>
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <label className="flex items-center gap-2 text-sm text-ink-secondary">
                              <Checkbox
                                id="ticket-comment-internal"
                                checked={commentInternal}
                                onChange={(e) => setCommentInternal(e.currentTarget.checked)}
                              />
                              Internal note (never visible to the requester)
                            </label>
                            <Button
                              type="submit"
                              disabled={postingComment || commentBody.trim() === ""}
                            >
                              {postingComment
                                ? "Posting…"
                                : commentInternal
                                  ? "Add internal note"
                                  : "Send reply"}
                            </Button>
                          </div>
                        </form>
                      ) : null}
                    </div>
                  ),
                },
                {
                  value: "activity",
                  label: "Activity",
                  content: (
                    <div className="pt-2">
                      <Timeline
                        items={[
                          {
                            id: "created",
                            actor: "System",
                            timestamp: new Date(ticket.createdAt).toLocaleString(),
                            dateTime: ticket.createdAt,
                            body: "Ticket created.",
                          },
                          {
                            id: "updated",
                            actor: "System",
                            timestamp: new Date(ticket.updatedAt).toLocaleString(),
                            dateTime: ticket.updatedAt,
                            body: "Ticket last updated.",
                          },
                        ]}
                      />
                    </div>
                  ),
                },
              ]}
            />
          </Card>
        }
        side={
          <>
            <Card aria-label="Ticket properties">
              <CardHeader title="Properties" />
              <PropertyList
                items={[
                  {
                    label: "Status",
                    value: <Badge tone={statusTone(ticket.status)}>{ticket.status}</Badge>,
                  },
                  {
                    label: "Priority",
                    value: <Badge tone={priorityTone(ticket.priority)}>{ticket.priority}</Badge>,
                  },
                  { label: "Channel", value: <span className="capitalize">{ticket.channel}</span> },
                  {
                    label: "Requester",
                    value: <span className="break-all">{ticket.requesterId}</span>,
                  },
                  {
                    label: "Assignee",
                    value: ticket.assigneeId ?? (
                      <span className="font-normal text-ink-muted">Unassigned</span>
                    ),
                  },
                ]}
              />
            </Card>
            <RecordFiles subjectType="ticket" subjectId={id} />
            <Card aria-labelledby="ticket-sla-title">
              <CardHeader id="ticket-sla-title" title="Service levels" />
              <PropertyList
                items={[
                  {
                    label: "First response due",
                    value:
                      ticket.firstResponseAt !== null
                        ? `Responded ${new Date(ticket.firstResponseAt).toLocaleString()}`
                        : ticket.firstResponseDueAt !== null
                          ? new Date(ticket.firstResponseDueAt).toLocaleString()
                          : null,
                  },
                  {
                    label: "Resolution due",
                    value:
                      ticket.resolvedAt !== null
                        ? `Resolved ${new Date(ticket.resolvedAt).toLocaleString()}`
                        : ticket.resolutionDueAt !== null
                          ? new Date(ticket.resolutionDueAt).toLocaleString()
                          : null,
                  },
                  { label: "Created", value: new Date(ticket.createdAt).toLocaleDateString() },
                  { label: "Last updated", value: new Date(ticket.updatedAt).toLocaleDateString() },
                ]}
              />
            </Card>
            {ticket.description ? (
              <Card aria-labelledby="ticket-description-title">
                <CardHeader id="ticket-description-title" title="Description" />
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink-secondary">
                  {ticket.description}
                </p>
              </Card>
            ) : null}
          </>
        }
      />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${ticket.subject}?`}
        description="The ticket moves to trash and can be restored."
        confirmLabel="Delete"
        danger
        onConfirm={() => void remove()}
      />
    </div>
  )
}
