"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Badge, Button, cn, EmptyState, ErrorState, Select, Skeleton } from "@unsealed-crm/ui"
import { ApiError, apiFetchRaw } from "@/lib/api-client"
import { ChannelNotice, RequireChannel } from "@/components/channel-notice"
import { useChannel } from "@/lib/use-channels"
import { useWorkspaceAccess } from "@/lib/use-me"
import {
  ActionLink,
  Card,
  Icon,
  ListToolbar,
  PAGE_ICONS,
  PageHeader,
  SearchInput,
} from "@/components/page"
import type { WhatsAppConversation, WhatsAppConversationListResponse } from "./types"

function formatTimestamp(value: string | null): string {
  if (!value) return "—"
  try {
    return new Date(value).toLocaleString()
  } catch {
    return "—"
  }
}

/** WhatsApp conversation list (spec 16-whatsapp, P0). */
export default function WhatsAppConversationsPage() {
  const access = useWorkspaceAccess()
  const channel = useChannel("whatsapp")
  const canCreate = access.can("create") && channel.available
  const [rows, setRows] = useState<WhatsAppConversation[]>([])
  const [pagination, setPagination] = useState<{ nextCursor: string | null; limit: number }>({
    nextCursor: null,
    limit: 25,
  })
  const [cursor, setCursor] = useState<string | null>(null)
  const [status, setStatus] = useState<string>("")
  const [search, setSearch] = useState("")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({ limit: "25" })
      if (cursor) qs.set("cursor", cursor)
      if (status) qs.set("status", status)
      const res = await apiFetchRaw<WhatsAppConversationListResponse>(
        `/api/v1/whatsapp/conversations?${qs.toString()}`,
      )
      setRows(res.data)
      setPagination(res.pagination)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load WhatsApp conversations.")
    } finally {
      setLoading(false)
    }
  }, [cursor, status])

  useEffect(() => {
    void load()
  }, [load])

  const visible = search.trim()
    ? rows.filter((row) => row.contactPhone.includes(search.trim()))
    : rows

  const header = (
    <PageHeader
      eyebrow="Engage"
      title="WhatsApp"
      description="Conversations with your contacts on WhatsApp Business."
      actions={
        canCreate ? (
          <ActionLink href="/app/whatsapp/new" icon={PAGE_ICONS.plus}>
            New conversation
          </ActionLink>
        ) : null
      }
    />
  )

  // Nothing can be sent and there is nothing to read: one explanation instead of an empty list
  // with filters. Conversations from an earlier connection stay readable below.
  const nothingToRead = !loading && error === null && rows.length === 0 && !cursor && !status
  if (nothingToRead && channel.state?.available === false) {
    return (
      <div className="mx-auto max-w-[1440px]">
        {header}
        <RequireChannel channel="whatsapp">{null}</RequireChannel>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-[1440px]">
      {header}
      <ChannelNotice channel="whatsapp" />

      <ListToolbar
        search={
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="Search by phone number…"
            label="Search conversations"
          />
        }
        extra={
          <Select
            aria-label="Filter by status"
            value={status}
            onChange={(e) => {
              setStatus(e.currentTarget.value)
              setCursor(null)
            }}
            className="h-11 w-40 rounded-pill border-0 bg-surface-2 pl-4 font-semibold"
            options={[
              { value: "", label: "All statuses" },
              { value: "open", label: "Open" },
              { value: "archived", label: "Archived" },
            ]}
          />
        }
      />

      {error !== null ? (
        <Card>
          <ErrorState message={error} onRetry={() => void load()} />
        </Card>
      ) : loading && rows.length === 0 ? (
        <div
          className="flex flex-col gap-1 rounded-card bg-surface-1 p-2 shadow-card"
          aria-busy="true"
          aria-label="Loading conversations"
        >
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-[68px] w-full rounded-[18px]" />
          ))}
        </div>
      ) : visible.length === 0 ? (
        <Card>
          <EmptyState
            title="No conversations yet"
            description="Conversations appear automatically when a contact messages you on WhatsApp, or start one from a template."
            action={
              canCreate ? (
                <ActionLink href="/app/whatsapp/new" icon={PAGE_ICONS.plus}>
                  New conversation
                </ActionLink>
              ) : null
            }
          />
        </Card>
      ) : (
        <Card as="div" className="p-2 md:p-2">
          <ul className="flex flex-col gap-1" aria-label="Conversations">
            {visible.map((row) => {
              const unread = row.unreadCount > 0
              return (
                <li key={row.id}>
                  <Link
                    href={`/app/whatsapp/${row.id}`}
                    className="flex items-center gap-3 rounded-[18px] p-3 transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
                  >
                    <span
                      aria-hidden="true"
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-series-3 text-white"
                    >
                      <Icon className="h-[18px] w-[18px]">{PAGE_ICONS.chat}</Icon>
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span
                        className={cn(
                          "truncate text-sm text-ink-primary",
                          unread ? "font-bold" : "font-semibold",
                        )}
                      >
                        {row.contactPhone}
                      </span>
                      <span
                        className={cn(
                          "truncate text-[13px]",
                          unread ? "text-ink-primary" : "text-ink-secondary",
                        )}
                      >
                        {row.lastMessagePreview ?? "No messages yet"}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1.5">
                      <span className="text-[12px] tabular-nums text-ink-muted">
                        {formatTimestamp(row.lastMessageAt)}
                      </span>
                      <span className="flex items-center gap-1.5">
                        <Badge tone={row.status === "open" ? "success" : "secondary"}>
                          {row.status}
                        </Badge>
                        {unread ? (
                          <span
                            className="flex h-6 min-w-6 items-center justify-center rounded-full bg-brand px-1.5 text-[11px] font-bold tabular-nums text-surface-1"
                            aria-label={`${row.unreadCount} unread`}
                          >
                            {row.unreadCount}
                          </span>
                        ) : null}
                      </span>
                    </span>
                  </Link>
                </li>
              )
            })}
          </ul>

          {pagination.nextCursor || cursor ? (
            <div className="mt-1 flex items-center justify-between border-t border-border px-1 pt-2">
              <Button variant="ghost" size="sm" disabled={!cursor} onClick={() => setCursor(null)}>
                Newest
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={!pagination.nextCursor}
                onClick={() => setCursor(pagination.nextCursor)}
              >
                Older
              </Button>
            </div>
          ) : null}
        </Card>
      )}
    </div>
  )
}
