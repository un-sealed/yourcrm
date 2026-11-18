"use client"

import { useCallback, useEffect, useState } from "react"
import { Badge, Button, cn, EmptyState, ErrorState, Skeleton } from "@unsealed-crm/ui"
import { ApiError, apiFetch, apiFetchRaw } from "@/lib/api-client"
import { ActionLink, Card, CardHeader, Icon, PageHeader } from "@/components/page"

import { categoryIcon, humanize } from "./category-icon"
import { categoryLabel, type AppNotification, type NotificationListResponse } from "./types"

const CHECK_ICON = <path d="M20 6 9 17l-5-5" />

/** Notification center: unread-first list, mark read / mark all read / delete, cursor pagination. */
export default function NotificationsPage() {
  const [rows, setRows] = useState<AppNotification[]>([])
  const [pagination, setPagination] = useState<{ nextCursor: string | null; limit: number }>({
    nextCursor: null,
    limit: 25,
  })
  const [cursor, setCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [workingId, setWorkingId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({ limit: "25" })
      if (cursor) qs.set("cursor", cursor)
      const res = await apiFetchRaw<NotificationListResponse>(
        `/api/v1/notifications?${qs.toString()}`,
      )
      setRows((prev) => (cursor ? [...prev, ...res.data] : res.data))
      setPagination(res.pagination)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load notifications.")
    } finally {
      setLoading(false)
    }
  }, [cursor])

  useEffect(() => {
    void load()
  }, [load])

  const markRead = async (id: string) => {
    setWorkingId(id)
    try {
      const updated = await apiFetch<AppNotification>(`/api/v1/notifications/${id}/read`, {
        method: "POST",
      })
      setRows((prev) => prev.map((n) => (n.id === id ? updated : n)))
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not mark as read.")
    } finally {
      setWorkingId(null)
    }
  }

  const markAllRead = async () => {
    try {
      await apiFetch("/api/v1/notifications/read-all", { method: "POST" })
      setRows((prev) => prev.map((n) => ({ ...n, readAt: n.readAt ?? new Date().toISOString() })))
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not mark all as read.")
    }
  }

  const remove = async (id: string) => {
    setWorkingId(id)
    try {
      await apiFetch(`/api/v1/notifications/${id}`, { method: "DELETE" })
      setRows((prev) => prev.filter((n) => n.id !== id))
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not delete this notification.")
    } finally {
      setWorkingId(null)
    }
  }

  const unreadCount = rows.filter((n) => n.readAt === null).length

  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader
        eyebrow="Workspace"
        title="Notifications"
        count={rows.length > 0 ? unreadCount : null}
        description="Mentions, assignments and alerts that need your attention."
        actions={
          <>
            <ActionLink href="/app/settings/notifications" variant="outline">
              Preferences
            </ActionLink>
            <Button size="lg" disabled={unreadCount === 0} onClick={() => void markAllRead()}>
              <Icon className="h-4 w-4">{CHECK_ICON}</Icon>
              Mark all read
            </Button>
          </>
        }
      />

      {error !== null ? (
        <Card>
          <ErrorState message={error} onRetry={() => void load()} />
        </Card>
      ) : loading && rows.length === 0 ? (
        <Card aria-busy="true" aria-label="Loading notifications">
          <div className="flex flex-col gap-2">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-[76px] w-full rounded-[16px]" />
            ))}
          </div>
        </Card>
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState
            title="No notifications yet"
            description="Mentions, assignments and automation alerts will show up here."
            action={
              <ActionLink href="/app/settings/notifications" variant="outline">
                Choose what you hear about
              </ActionLink>
            }
          />
        </Card>
      ) : (
        <Card aria-labelledby="notifications-feed-title">
          <CardHeader
            id="notifications-feed-title"
            title="Feed"
            subtitle={
              unreadCount === 0
                ? "You're all caught up."
                : `${unreadCount} unread ${unreadCount === 1 ? "notification" : "notifications"}`
            }
          />
          <ul className="flex flex-col gap-1.5">
            {rows.map((n) => {
              const unread = n.readAt === null
              return (
                <li
                  key={n.id}
                  className={cn(
                    "flex flex-wrap items-start justify-between gap-3 rounded-[16px] p-3 transition-colors sm:flex-nowrap",
                    unread ? "bg-surface-2" : "hover:bg-surface-2",
                  )}
                >
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <span className="relative shrink-0">
                      <span
                        className={cn(
                          "flex h-10 w-10 items-center justify-center rounded-full",
                          unread ? "bg-surface-1 text-ink-primary" : "bg-surface-2 text-ink-muted",
                        )}
                      >
                        <Icon className="h-[18px] w-[18px]">{categoryIcon(n.type)}</Icon>
                      </span>
                      {unread ? (
                        <span
                          aria-label="Unread"
                          className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full bg-brand ring-2 ring-surface-2"
                        />
                      ) : null}
                    </span>
                    <div className="flex min-w-0 flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={cn(
                            "text-sm",
                            unread
                              ? "font-semibold text-ink-primary"
                              : "font-medium text-ink-secondary",
                          )}
                        >
                          {n.title}
                        </span>
                        <Badge tone="secondary" className={unread ? "bg-surface-1" : undefined}>
                          {humanize(categoryLabel(n.type))}
                        </Badge>
                      </div>
                      {n.body ? <p className="text-sm text-ink-secondary">{n.body}</p> : null}
                      <time
                        dateTime={n.createdAt}
                        className="text-[12px] tabular-nums text-ink-muted"
                      >
                        {new Date(n.createdAt).toLocaleString()}
                      </time>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5 pl-[52px] sm:pl-0">
                    {unread ? (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={workingId === n.id}
                        onClick={() => void markRead(n.id)}
                      >
                        Mark read
                      </Button>
                    ) : null}
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={workingId === n.id}
                      onClick={() => void remove(n.id)}
                    >
                      Delete
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>

          {pagination.nextCursor ? (
            <div className="mt-4 flex justify-center border-t border-border pt-4">
              <Button
                variant="secondary"
                disabled={loading}
                onClick={() => setCursor(pagination.nextCursor)}
              >
                {loading ? "Loading…" : "Load more"}
              </Button>
            </div>
          ) : null}
        </Card>
      )}
    </div>
  )
}
