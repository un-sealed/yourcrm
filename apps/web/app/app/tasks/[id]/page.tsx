"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import {
  Badge,
  Button,
  ConfirmDialog,
  DatePicker,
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
import { useWorkspaceAccess } from "@/lib/use-me"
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
import { formatDueDate, isOverdue, type Task } from "../_components/task-helpers"

const STATUS_OPTIONS = [
  { value: "open", label: "Open" },
  { value: "in_progress", label: "In progress" },
  { value: "completed", label: "Completed" },
  { value: "archived", label: "Archived" },
]

const PRIORITY_OPTIONS = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "urgent", label: "Urgent" },
]

const PRIORITY_TONES = {
  low: "secondary",
  medium: "secondary",
  high: "warning",
  urgent: "destructive",
} as const

const CHECK_ICON = <path d="M20 6 9 17l-5-5" />
const REOPEN_ICON = <path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5" />

function toDateInput(value: string | null): string {
  if (!value) return ""
  return new Date(value).toISOString().slice(0, 10)
}

/** Task detail: header, tabbed overview/timeline, edit, complete/reopen, delete. */
export default function TaskDetailPage() {
  const params = useParams<{ id: string }>()
  const router = useRouter()
  const id = params.id
  const [task, setTask] = useState<Task | null>(null)
  const [tab, setTab] = useState("overview")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const [status, setStatus] = useState("open")
  const [priority, setPriority] = useState("medium")
  const [dueDate, setDueDate] = useState("")
  const [assigneeId, setAssigneeId] = useState("")
  const [saving, setSaving] = useState(false)
  const [toggling, setToggling] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const access = useWorkspaceAccess()
  const canUpdate = access.can("update")

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const data = await apiFetch<Task>(`/api/v1/tasks/${id}`)
      setTask(data)
      setTitle(data.title)
      setDescription(data.description ?? "")
      setStatus(data.status)
      setPriority(data.priority)
      setDueDate(toDateInput(data.dueDate))
      setAssigneeId(data.assigneeId ?? "")
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load this task.")
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (title.trim() === "") {
      toast({ title: "Title is required" })
      return
    }
    setSaving(true)
    try {
      const updated = await apiFetch<Task>(`/api/v1/tasks/${id}`, {
        method: "PATCH",
        body: {
          title: title.trim(),
          description: description.trim() === "" ? null : description.trim(),
          status,
          priority,
          dueDate: dueDate === "" ? null : new Date(dueDate).toISOString(),
          assigneeId: assigneeId.trim() === "" ? null : assigneeId.trim(),
        },
      })
      setTask(updated)
      toast({ title: "Task updated" })
    } catch (err) {
      toast({
        title: "Update failed",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setSaving(false)
    }
  }

  const toggleComplete = async () => {
    if (!task) return
    setToggling(true)
    try {
      const action = task.status === "completed" ? "reopen" : "complete"
      const updated = await apiFetch<Task>(`/api/v1/tasks/${id}/${action}`, { method: "POST" })
      setTask(updated)
      setStatus(updated.status)
      toast({ title: action === "complete" ? "Task completed" : "Task reopened" })
    } catch (err) {
      toast({
        title: "Could not update the task",
        description: err instanceof ApiError ? err.message : "Try again.",
      })
    } finally {
      setToggling(false)
    }
  }

  const remove = async () => {
    try {
      await apiFetch(`/api/v1/tasks/${id}`, { method: "DELETE" })
      toast({ title: "Task deleted", description: "It can be restored from trash." })
      router.push("/app/tasks")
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
        aria-label="Loading task"
      >
        <Skeleton className="h-8 w-28 rounded-pill" />
        <Skeleton className="h-[200px] w-full rounded-card" />
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <Skeleton className="h-[420px] rounded-card" />
          <div className="flex flex-col gap-4">
            <Skeleton className="h-[200px] rounded-card" />
            <Skeleton className="h-[140px] rounded-card" />
          </div>
        </div>
      </div>
    )
  }

  if (error !== null || task === null) {
    return (
      <div className="mx-auto max-w-[1440px]">
        <BackLink href="/app/tasks" label="Tasks" className="mb-4" />
        <Card>
          <ErrorState message={error ?? "This task does not exist."} onRetry={() => void load()} />
        </Card>
      </div>
    )
  }

  const overdue = isOverdue(task)
  const completed = task.status === "completed"
  const hasRelations = task.personId !== null || task.companyId !== null || task.dealId !== null

  return (
    <div className="mx-auto max-w-[1440px]">
      <BackLink href="/app/tasks" label="Tasks" className="mb-4" />

      <RecordHero
        name={task.title}
        actions={
          <>
            {canUpdate ? (
              <QuickAction
                label={toggling ? "Saving…" : completed ? "Reopen" : "Complete"}
                icon={completed ? REOPEN_ICON : CHECK_ICON}
                tone={completed ? "plain" : "volt"}
                onClick={() => {
                  if (!toggling) void toggleComplete()
                }}
                disabled={toggling}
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
          title={task.title}
          subtitle={overdue ? "Overdue" : formatDueDate(task.dueDate)}
          status={{
            label: completed ? "completed" : overdue ? "overdue" : task.status.replace("_", " "),
            tone: completed ? "success" : overdue ? "destructive" : "secondary",
          }}
          owner={undefined}
        />
      </RecordHero>

      <DetailGrid
        main={
          <Card>
            <Tabs
              value={tab}
              onValueChange={setTab}
              ariaLabel="Task sections"
              items={[
                {
                  value: "overview",
                  label: "Overview",
                  content: (
                    <section aria-label="Edit task" className="pt-1">
                      <form onSubmit={save} className="flex flex-col gap-4">
                        <fieldset disabled={!canUpdate} className="contents">
                          <Field label="Title" htmlFor="task-title">
                            <TextField
                              id="task-title"
                              value={title}
                              onChange={(e) => setTitle(e.currentTarget.value)}
                            />
                          </Field>
                          <div className="grid gap-4 sm:grid-cols-2">
                            <Field label="Status" htmlFor="task-status">
                              <Select
                                id="task-status"
                                value={status}
                                onChange={(e) => setStatus(e.currentTarget.value)}
                                options={STATUS_OPTIONS}
                              />
                            </Field>
                            <Field label="Priority" htmlFor="task-priority">
                              <Select
                                id="task-priority"
                                value={priority}
                                onChange={(e) => setPriority(e.currentTarget.value)}
                                options={PRIORITY_OPTIONS}
                              />
                            </Field>
                          </div>
                          <div className="grid gap-4 sm:grid-cols-2">
                            <Field label="Due date" htmlFor="task-due">
                              <DatePicker
                                id="task-due"
                                value={dueDate}
                                onChange={(e) => setDueDate(e.currentTarget.value)}
                              />
                            </Field>
                            <Field label="Assignee id" htmlFor="task-assignee">
                              <TextField
                                id="task-assignee"
                                value={assigneeId}
                                onChange={(e) => setAssigneeId(e.currentTarget.value)}
                                placeholder="Unassigned"
                              />
                            </Field>
                          </div>
                          <Field label="Description" htmlFor="task-description">
                            <TextArea
                              id="task-description"
                              rows={6}
                              value={description}
                              onChange={(e) => setDescription(e.currentTarget.value)}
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
                        </fieldset>
                      </form>
                    </section>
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
                            timestamp: new Date(task.createdAt).toLocaleString(),
                            dateTime: task.createdAt,
                            body: "Task created.",
                          },
                          ...(task.completedAt
                            ? [
                                {
                                  id: "completed",
                                  actor: "System",
                                  timestamp: new Date(task.completedAt).toLocaleString(),
                                  dateTime: task.completedAt,
                                  body: "Task completed.",
                                },
                              ]
                            : []),
                          {
                            id: "updated",
                            actor: "System",
                            timestamp: new Date(task.updatedAt).toLocaleString(),
                            dateTime: task.updatedAt,
                            body: "Task last updated.",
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
            <Card aria-labelledby="task-schedule-title">
              <CardHeader id="task-schedule-title" title="Schedule" />
              <PropertyList
                items={[
                  {
                    label: "Due",
                    value: (
                      <span className="inline-flex flex-wrap items-center justify-end gap-2">
                        <span className={overdue ? "text-bad" : undefined}>
                          {formatDueDate(task.dueDate)}
                        </span>
                        {overdue ? <Badge tone="destructive">Overdue</Badge> : null}
                      </span>
                    ),
                  },
                  {
                    label: "Priority",
                    value: (
                      <Badge
                        tone={
                          PRIORITY_TONES[task.priority as keyof typeof PRIORITY_TONES] ??
                          "secondary"
                        }
                      >
                        {task.priority}
                      </Badge>
                    ),
                  },
                  {
                    label: "Status",
                    value: <span className="capitalize">{task.status.replace("_", " ")}</span>,
                  },
                  ...(task.completedAt
                    ? [
                        {
                          label: "Completed",
                          value: new Date(task.completedAt).toLocaleString(),
                        },
                      ]
                    : []),
                ]}
              />
            </Card>
            <Card aria-labelledby="task-assignment-title">
              <CardHeader id="task-assignment-title" title="Assignment" />
              <PropertyList
                items={[
                  {
                    label: "Assignee",
                    value: task.assigneeId ?? (
                      <span className="font-normal text-ink-muted">Unassigned</span>
                    ),
                  },
                ]}
              />
            </Card>
            <Card aria-labelledby="task-related-title">
              <CardHeader id="task-related-title" title="Related records" />
              {hasRelations ? (
                <PropertyList
                  items={[
                    ...(task.personId
                      ? [
                          {
                            label: "Person",
                            value: (
                              <Link
                                href={`/app/people/${task.personId}`}
                                className="text-ink-primary hover:underline"
                              >
                                {task.personId}
                              </Link>
                            ),
                          },
                        ]
                      : []),
                    ...(task.companyId ? [{ label: "Company", value: task.companyId }] : []),
                    ...(task.dealId ? [{ label: "Deal", value: task.dealId }] : []),
                  ]}
                />
              ) : (
                <EmptyState
                  className="py-6"
                  title="No related records"
                  description="Link this task to a person, company or deal when you edit it."
                />
              )}
            </Card>
            {task.description ? (
              <Card aria-labelledby="task-description-title">
                <CardHeader id="task-description-title" title="Description" />
                <p className="whitespace-pre-wrap text-sm leading-relaxed text-ink-secondary">
                  {task.description}
                </p>
              </Card>
            ) : null}
          </>
        }
      />

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${task.title}?`}
        description="The task moves to trash and can be restored."
        confirmLabel="Delete"
        danger
        onConfirm={() => void remove()}
      />
    </div>
  )
}
