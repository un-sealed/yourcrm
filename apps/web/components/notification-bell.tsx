"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { EmptyState, ErrorState, Skeleton, cn, useDismiss } from "@unsealed-crm/ui"
import { ApiError, apiFetch, apiFetchRaw } from "@/lib/api-client"
import { categoryIcon, categoryTone, timeAgo } from "@/app/app/notifications/category-icon"
import type { AppNotification, NotificationListResponse } from "@/app/app/notifications/types"

const POLL_INTERVAL_MS = 20_000
const PANEL_LIMIT = 8

/**
 * Notification bell + panel — the one component `app-shell.tsx` inserts
 * into the header (see the header change there for the exact diff).
 *
 * REALTIME: polls `/notifications/unread-count` every 20s rather than
 * opening the `workspace:<id>` WebSocket the API already serves at
 * `GET /api/v1/notifications/ws` (see
 * `apps/api/src/routes/modules/notifications.ts` "REALTIME" doc comment
 * and `apps/api/src/realtime/hub.ts`). Polling keeps this component simple
 * and resilient to dev-server reloads; wiring it to the socket instead is a
 * drop-in follow-up (replace the interval with a `WebSocket` that
 * invalidates the same state on message).
 */
export function NotificationBell() {
  const [open, setOpen] = useState(false)
  const [unread, setUnread] = useState(0)
  const [items, setItems] = useState<AppNotification[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  useDismiss(open, [rootRef], () => setOpen(false))

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false)
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [open])

  const refreshCount = useCallback(async () => {
    try {
      const res = await apiFetch<{ count: number }>("/api/v1/notifications/unread-count")
      setUnread(res.count)
    } catch {
      // Best-effort: a failed poll just leaves the last known count.
    }
  }, [])

  useEffect(() => {
    void refreshCount()
    const id = window.setInterval(() => void refreshCount(), POLL_INTERVAL_MS)
    return () => window.clearInterval(id)
  }, [refreshCount])

  const loadPanel = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await apiFetchRaw<NotificationListResponse>(
        `/api/v1/notifications?limit=${PANEL_LIMIT}`,
      )
      setItems(res.data)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load notifications.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (open) void loadPanel()
  }, [open, loadPanel])

  const markRead = async (id: string) => {
    try {
      await apiFetch(`/api/v1/notifications/${id}/read`, { method: "POST" })
      setItems((prev) =>
        prev.map((n) => (n.id === id ? { ...n, readAt: new Date().toISOString() } : n)),
      )
      void refreshCount()
    } catch {
      // Non-fatal: the row stays unread in the UI, matches server state.
    }
  }

  const markAllRead = async () => {
    try {
      await apiFetch("/api/v1/notifications/read-all", { method: "POST" })
      setItems((prev) => prev.map((n) => ({ ...n, readAt: n.readAt ?? new Date().toISOString() })))
      setUnread(0)
    } catch {
      void refreshCount()
    }
  }

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="relative flex h-11 w-11 items-center justify-center rounded-full bg-surface-1 text-ink-primary shadow-card transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.8}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className="h-[18px] w-[18px]"
        >
          <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {unread > 0 ? (
          <span
            aria-hidden="true"
            className="absolute right-1.5 top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-volt px-1 text-[10px] font-bold tabular-nums text-volt-ink ring-2 ring-surface-1"
          >
            {unread > 99 ? "99+" : unread}
          </span>
        ) : null}
      </button>

      {open ? (
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Notifications"
          className="absolute right-0 z-50 mt-2 flex w-[400px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-[22px] border border-border bg-surface-1 shadow-pop motion-safe:animate-pop-in"
        >
          <div className="flex items-center gap-2 px-4 pb-2 pt-3.5">
            <h2 className="text-[15px] font-semibold text-ink-primary">Notifications</h2>
            {unread > 0 ? (
              <span className="rounded-pill bg-volt px-2 py-0.5 text-[11px] font-bold text-volt-ink">
                {unread} new
              </span>
            ) : null}
            <span className="flex-1" />
            <button
              type="button"
              onClick={() => void markAllRead()}
              disabled={unread === 0}
              className="flex h-8 items-center gap-1.5 rounded-pill px-3 text-[12px] font-semibold text-ink-secondary transition-colors hover:bg-surface-2 hover:text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong disabled:pointer-events-none disabled:opacity-40"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2.2}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="h-3.5 w-3.5"
              >
                <path d="m2 12.5 4.5 4.5L15 8.5M11 16l1 1 9-9.5" />
              </svg>
              Mark all read
            </button>
            <Link
              href="/app/settings/notifications"
              aria-label="Notification settings"
              title="Notification settings"
              onClick={() => setOpen(false)}
              className="flex h-8 w-8 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-surface-2 hover:text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.8}
                strokeLinecap="round"
                aria-hidden="true"
                className="h-4 w-4"
              >
                <path d="M4 7h10M4 17h6M18 7h2M14 17h6" />
                <circle cx="16" cy="7" r="2" />
                <circle cx="12" cy="17" r="2" />
              </svg>
            </Link>
          </div>

          <div className="max-h-[min(26rem,calc(100vh-12rem))] overflow-y-auto overscroll-contain px-2">
            {loading && items.length === 0 ? (
              <div
                className="flex flex-col gap-2 p-2"
                aria-busy="true"
                aria-label="Loading notifications"
              >
                <Skeleton className="h-14 w-full rounded-[16px]" />
                <Skeleton className="h-14 w-full rounded-[16px]" />
                <Skeleton className="h-14 w-full rounded-[16px]" />
              </div>
            ) : error !== null ? (
              <ErrorState message={error} onRetry={() => void loadPanel()} />
            ) : items.length === 0 ? (
              <EmptyState title="No notifications yet" description="You're all caught up." />
            ) : (
              <ul className="flex flex-col gap-0.5 pb-1">
                {items.map((n) => {
                  const isUnread = n.readAt === null
                  const tone = categoryTone(n.type)
                  return (
                    <li key={n.id}>
                      <button
                        type="button"
                        onClick={() => void markRead(n.id)}
                        aria-label={`${isUnread ? "Unread: " : ""}${n.title}`}
                        className="flex w-full items-start gap-3 rounded-[16px] px-2.5 py-2.5 text-left transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            "mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full",
                            tone === "bad"
                              ? "bg-bad-soft text-bad"
                              : tone === "warn"
                                ? "bg-warn-soft text-warn"
                                : isUnread
                                  ? "bg-volt text-volt-ink"
                                  : "bg-surface-2 text-ink-secondary",
                          )}
                        >
                          <svg
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth={1.8}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            className="h-4 w-4"
                          >
                            {categoryIcon(n.type)}
                          </svg>
                        </span>
                        <span className="min-w-0 flex-1">
                          <span
                            className={cn(
                              "block text-[13.5px] leading-snug",
                              isUnread
                                ? "font-semibold text-ink-primary"
                                : "font-medium text-ink-secondary",
                            )}
                          >
                            {n.title}
                          </span>
                          {n.body ? (
                            <span className="mt-0.5 line-clamp-2 block text-xs leading-relaxed text-ink-muted">
                              {n.body}
                            </span>
                          ) : null}
                        </span>
                        <span className="flex shrink-0 flex-col items-end gap-1.5 pt-0.5">
                          <time
                            dateTime={n.createdAt}
                            className="text-[11px] font-medium text-ink-muted"
                          >
                            {timeAgo(n.createdAt)}
                          </time>
                          {isUnread ? (
                            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-brand" />
                          ) : null}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>

          <div className="border-t border-border p-2">
            <Link
              href="/app/notifications"
              onClick={() => setOpen(false)}
              className="flex h-10 items-center justify-center gap-1.5 rounded-pill bg-surface-2 text-[13px] font-semibold text-ink-primary transition-colors hover:bg-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
            >
              View all notifications
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="h-4 w-4"
              >
                <path d="M5 12h14M13 6l6 6-6 6" />
              </svg>
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  )
}
