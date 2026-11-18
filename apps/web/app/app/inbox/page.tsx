"use client"

import { useCallback, useEffect, useState } from "react"
import { Badge, Button, cn, EmptyState, ErrorState, Select, Skeleton } from "@unsealed-crm/ui"
import { ApiError, apiFetchRaw } from "@/lib/api-client"
import {
  ActionLink,
  Card,
  CardHeader,
  Icon,
  PAGE_ICONS,
  PageHeader,
  PropertyList,
} from "@/components/page"
import {
  DEFAULT_INBOX_FILTERS,
  formatInboxTimestamp,
  INBOX_CHANNEL_LABELS,
  inboxChannelTone,
  inboxItemHeadline,
  inboxItemHref,
  inboxItemSubline,
  inboxQueryString,
  type InboxChannel,
  type InboxFilters,
  type InboxItem,
  type InboxListResponse,
} from "./types"
import { useWorkspaceAccess } from "@/lib/use-me"

/** Channel glyph + disc tone. The channel word always travels with it (a11y). */
const CHANNEL_ICON: Record<InboxChannel, React.ReactNode> = {
  email: PAGE_ICONS.mail,
  whatsapp: PAGE_ICONS.chat,
  call: PAGE_ICONS.phone,
}

const CHANNEL_DISC: Record<InboxChannel, string> = {
  email: "bg-series-4 text-white",
  whatsapp: "bg-series-3 text-white",
  call: "bg-series-2 text-white",
}

const TOOLBAR_SELECT = "h-11 rounded-pill border-0 bg-surface-2 pl-4 font-semibold"

function ChannelDisc({ channel, size = "md" }: { channel: InboxChannel; size?: "md" | "lg" }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full",
        size === "md" ? "h-10 w-10" : "h-14 w-14",
        CHANNEL_DISC[channel],
      )}
    >
      <Icon className={size === "md" ? "h-[18px] w-[18px]" : "h-6 w-6"}>
        {CHANNEL_ICON[channel]}
      </Icon>
    </span>
  )
}

/** Short relative-ish time for the list column; full timestamp lives in the pane. */
function shortTime(value: string | null): string {
  if (!value) return "—"
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return "—"
  const now = new Date()
  if (parsed.toDateString() === now.toDateString()) {
    return parsed.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
  }
  return parsed.toLocaleDateString(undefined, { month: "short", day: "numeric" })
}

/**
 * Unified inbox stream (spec 15-unified-inbox, P0).
 *
 * One ordered list across email threads, WhatsApp conversations and calls,
 * with the filters the API supports (channel, read state, assignment,
 * archived) and the three mutations it exposes (claim/unassign, read/unread,
 * archive/restore). Opening an item navigates to the owning module's detail
 * page — this page renders no thread, no composer and no call detail.
 *
 * Layout is a two-pane triage view (docs/design/DASHBOARD-REDESIGN.md §4,
 * workspace archetype): the stream on the left, the selected item's summary
 * and triage actions on the right. Below `lg` the actions fold into the
 * selected row instead.
 *
 * Every mutation refetches the page rather than patching state optimistically:
 * the read/unread flag is derived server-side from a watermark against the
 * conversation's last activity, so the server's answer is the only correct one.
 */
export default function UnifiedInboxPage() {
  const access = useWorkspaceAccess()
  const canSendEmail = access.can("send_external")
  const [items, setItems] = useState<InboxItem[]>([])
  const [pagination, setPagination] = useState<{ nextCursor: string | null; limit: number }>({
    nextCursor: null,
    limit: 25,
  })
  const [cursor, setCursor] = useState<string | null>(null)
  const [filters, setFilters] = useState<InboxFilters>(DEFAULT_INBOX_FILTERS)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await apiFetchRaw<InboxListResponse>(
        `/api/v1/inbox?${inboxQueryString(filters, cursor)}`,
      )
      setItems(res.data)
      setPagination(res.pagination)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load the inbox.")
    } finally {
      setLoading(false)
    }
  }, [cursor, filters])

  useEffect(() => {
    void load()
  }, [load])

  const updateFilters = (patch: Partial<InboxFilters>) => {
    setCursor(null)
    setFilters((current) => ({ ...current, ...patch }))
  }

  const act = useCallback(
    async (item: InboxItem, path: string, method: "POST" | "DELETE") => {
      setBusyId(item.id)
      setError(null)
      try {
        await apiFetchRaw(`/api/v1/inbox/${item.channel}/${item.sourceId}${path}`, { method })
        await load()
      } catch (err) {
        setError(err instanceof ApiError ? err.message : "That action could not be completed.")
      } finally {
        setBusyId(null)
      }
    },
    [load],
  )

  const selected = items.find((item) => item.id === selectedId) ?? items[0] ?? null
  const unreadCount = items.filter((item) => item.unread).length

  const triageActions = (item: InboxItem) => {
    // Assign / read / archive all go through the inbox service's `update`.
    if (!access.can("update")) return null
    const busy = busyId === item.id
    return (
      <>
        <Button
          variant="secondary"
          size="sm"
          disabled={busy}
          onClick={() =>
            void act(
              item,
              item.assignedTo ? "/assignee" : "/assignee/me",
              item.assignedTo ? "DELETE" : "POST",
            )
          }
        >
          {item.assignedTo ? "Unassign" : "Assign to me"}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={busy}
          onClick={() => void act(item, "/read", item.unread ? "POST" : "DELETE")}
        >
          {item.unread ? "Mark read" : "Mark unread"}
        </Button>
        <Button
          variant="secondary"
          size="sm"
          disabled={busy}
          onClick={() => void act(item, "/archive", item.archived ? "DELETE" : "POST")}
        >
          {item.archived ? "Restore" : "Archive"}
        </Button>
      </>
    )
  }

  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader
        eyebrow="Workspace"
        title="Inbox"
        count={!loading && error === null && unreadCount > 0 ? `${unreadCount} unread` : null}
        description="Email, WhatsApp and calls in one stream."
        actions={
          canSendEmail ? (
            <ActionLink href="/app/email/new" variant="outline" icon={PAGE_ICONS.mail}>
              Send an email
            </ActionLink>
          ) : null
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-2 rounded-card bg-surface-1 p-2.5 shadow-card">
        <Select
          aria-label="Filter by channel"
          value={filters.channel}
          onChange={(e) =>
            updateFilters({ channel: e.currentTarget.value as InboxFilters["channel"] })
          }
          className={cn(TOOLBAR_SELECT, "w-44")}
          options={[
            { value: "", label: "All channels" },
            { value: "email", label: "Email" },
            { value: "whatsapp", label: "WhatsApp" },
            { value: "call", label: "Calls" },
          ]}
        />
        <Select
          aria-label="Filter by read state"
          value={filters.readState}
          onChange={(e) =>
            updateFilters({ readState: e.currentTarget.value as InboxFilters["readState"] })
          }
          className={cn(TOOLBAR_SELECT, "w-44")}
          options={[
            { value: "", label: "Read and unread" },
            { value: "unread", label: "Unread only" },
            { value: "read", label: "Read only" },
          ]}
        />
        <Select
          aria-label="Filter by assignment"
          value={filters.assigned}
          onChange={(e) =>
            updateFilters({ assigned: e.currentTarget.value as InboxFilters["assigned"] })
          }
          className={cn(TOOLBAR_SELECT, "w-48")}
          options={[
            { value: "anyone", label: "Anyone" },
            { value: "me", label: "Assigned to me" },
            { value: "unassigned", label: "Unassigned" },
          ]}
        />
        <Select
          aria-label="Filter by archived state"
          value={filters.archived ? "archived" : "live"}
          onChange={(e) => updateFilters({ archived: e.currentTarget.value === "archived" })}
          className={cn(TOOLBAR_SELECT, "w-40 md:ml-auto")}
          options={[
            { value: "live", label: "Inbox" },
            { value: "archived", label: "Archived" },
          ]}
        />
      </div>

      {error !== null ? (
        <Card>
          <ErrorState message={error} onRetry={() => void load()} />
        </Card>
      ) : loading && items.length === 0 ? (
        <div
          className="grid items-start gap-4 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]"
          aria-busy="true"
          aria-label="Loading inbox"
        >
          <div className="flex flex-col gap-2 rounded-card bg-surface-1 p-2 shadow-card">
            {[0, 1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-[76px] w-full rounded-[18px]" />
            ))}
          </div>
          <Skeleton className="hidden h-[420px] rounded-card lg:block" />
        </div>
      ) : items.length === 0 ? (
        <Card>
          <EmptyState
            title={filters.archived ? "Nothing archived" : "Your inbox is empty"}
            description={
              filters.archived
                ? "Conversations you archive from the inbox appear here."
                : "Conversations show up here automatically as email, WhatsApp messages and calls arrive. Start one from Email, WhatsApp or Calling."
            }
            action={
              canSendEmail ? (
                <ActionLink href="/app/email/new" icon={PAGE_ICONS.mail}>
                  Send an email
                </ActionLink>
              ) : null
            }
          />
        </Card>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
          <Card as="div" className="p-2 md:p-2">
            <ul className="flex flex-col gap-1" aria-label="Conversations">
              {items.map((item) => {
                const isSelected = selected?.id === item.id
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(item.id)}
                      aria-current={isSelected ? "true" : undefined}
                      className={cn(
                        "relative flex w-full items-start gap-3 rounded-[18px] p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong",
                        isSelected ? "bg-surface-2" : "hover:bg-surface-2",
                      )}
                    >
                      {isSelected ? (
                        <span
                          aria-hidden="true"
                          className="absolute inset-y-4 left-0 w-1 rounded-r-full bg-volt"
                        />
                      ) : null}
                      <ChannelDisc channel={item.channel} />
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="flex items-center gap-2">
                          <span
                            className={cn(
                              "min-w-0 flex-1 truncate text-sm text-ink-primary",
                              item.unread ? "font-bold" : "font-medium",
                            )}
                          >
                            {inboxItemHeadline(item)}
                          </span>
                          <time
                            dateTime={item.sortAt}
                            className={cn(
                              "shrink-0 text-[12px] tabular-nums",
                              item.unread ? "font-semibold text-ink-primary" : "text-ink-muted",
                            )}
                          >
                            {shortTime(item.sortAt)}
                          </time>
                        </span>
                        <span className="flex items-center gap-2">
                          <span className="min-w-0 flex-1 truncate text-[13px] text-ink-secondary">
                            <span className="sr-only">{INBOX_CHANNEL_LABELS[item.channel]}: </span>
                            {inboxItemSubline(item)}
                          </span>
                          {item.unread ? (
                            <span className="flex shrink-0 items-center">
                              <span
                                aria-hidden="true"
                                className="h-2.5 w-2.5 rounded-full bg-brand"
                              />
                              <span className="sr-only">Unread</span>
                            </span>
                          ) : null}
                        </span>
                        {item.assignedTo || item.archived ? (
                          <span className="mt-1 flex flex-wrap gap-1.5">
                            {item.assignedTo ? <Badge tone="outline">Assigned</Badge> : null}
                            {item.archived ? <Badge tone="secondary">Archived</Badge> : null}
                          </span>
                        ) : null}
                      </span>
                    </button>
                    {isSelected ? (
                      <div className="flex flex-wrap items-center gap-2 px-3 pb-3 pt-2 lg:hidden">
                        <ActionLink href={inboxItemHref(item)} className="h-8 px-3.5 text-[13px]">
                          Open
                        </ActionLink>
                        {triageActions(item)}
                      </div>
                    ) : null}
                  </li>
                )
              })}
            </ul>

            {pagination.nextCursor || cursor ? (
              <div className="mt-1 flex items-center justify-between border-t border-border px-1 pt-2">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={!cursor}
                  onClick={() => setCursor(null)}
                >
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

          {selected ? (
            <Card className="hidden lg:block" aria-labelledby="inbox-selected-title">
              <div className="flex items-start gap-4">
                <ChannelDisc channel={selected.channel} size="lg" />
                <div className="min-w-0 flex-1">
                  <h2
                    id="inbox-selected-title"
                    className="truncate text-[22px] font-light tracking-[-0.02em] text-ink-primary"
                  >
                    {inboxItemHeadline(selected)}
                  </h2>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <Badge tone={inboxChannelTone(selected.channel)}>
                      {INBOX_CHANNEL_LABELS[selected.channel]}
                    </Badge>
                    {selected.unread ? <Badge tone="default">Unread</Badge> : null}
                    {selected.assignedTo ? <Badge tone="outline">Assigned</Badge> : null}
                    {selected.archived ? <Badge tone="secondary">Archived</Badge> : null}
                  </div>
                </div>
                <ActionLink
                  href={inboxItemHref(selected)}
                  icon={PAGE_ICONS.arrowUpRight}
                  className="shrink-0"
                >
                  Open
                </ActionLink>
              </div>

              <div className="mt-6 rounded-[16px] bg-surface-2 p-4">
                <p className="text-[12px] font-semibold text-ink-muted">Latest</p>
                <p className="mt-1 whitespace-pre-wrap break-words text-sm text-ink-primary">
                  {selected.preview ?? inboxItemSubline(selected)}
                </p>
              </div>

              <div className="mt-6">
                <CardHeader title="Details" className="mb-3" />
                <PropertyList
                  items={[
                    { label: "Channel", value: INBOX_CHANNEL_LABELS[selected.channel] },
                    { label: "Participant", value: selected.participant },
                    {
                      label: "Direction",
                      value: selected.direction ? (
                        <span className="capitalize">{selected.direction}</span>
                      ) : null,
                    },
                    {
                      label: "Status",
                      value: selected.status ? (
                        <span className="capitalize">{selected.status}</span>
                      ) : null,
                    },
                    { label: "Assignment", value: selected.assignedTo ? "Assigned" : "Unassigned" },
                    { label: "Last activity", value: formatInboxTimestamp(selected.sortAt) },
                  ]}
                />
              </div>

              <div className="mt-6 flex flex-wrap gap-2 border-t border-border pt-4">
                {triageActions(selected)}
              </div>
            </Card>
          ) : null}
        </div>
      )}
    </div>
  )
}
