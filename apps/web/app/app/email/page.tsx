"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  Select,
  type DataTableColumn,
} from "@unsealed-crm/ui"
import { ApiError, apiFetchRaw } from "@/lib/api-client"
import { ChannelNotice } from "@/components/channel-notice"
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
import {
  EMAIL_THREAD_STATUS_OPTIONS,
  emailThreadTitle,
  formatEmailTimestamp,
  type EmailThreadListResponse,
  type EmailThreadSummary,
} from "./types"

function threadColumns(): DataTableColumn<EmailThreadSummary>[] {
  return [
    {
      id: "subject",
      header: "Subject",
      accessor: (row) => (
        <Link
          href={`/app/email/${row.id}`}
          className="group inline-flex min-w-0 items-center gap-3 font-semibold text-ink-primary"
          title={emailThreadTitle(row)}
        >
          <span
            aria-hidden="true"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-2 text-ink-primary"
          >
            <Icon className="h-4 w-4">{PAGE_ICONS.mail}</Icon>
          </span>
          <span className="truncate group-hover:underline">{emailThreadTitle(row)}</span>
        </Link>
      ),
    },
    {
      id: "messages",
      header: "Messages",
      accessor: (row) => (
        <span className="tabular-nums text-ink-secondary">{row.messageCount}</span>
      ),
    },
    {
      id: "status",
      header: "Status",
      accessor: (row) => (
        <Badge tone={row.status === "open" ? "info" : "secondary"}>{row.status}</Badge>
      ),
    },
    {
      id: "linked",
      header: "Linked to",
      accessor: (row) => {
        const links = [
          row.personId ? "Person" : null,
          row.companyId ? "Company" : null,
          row.dealId ? "Deal" : null,
        ].filter((value): value is string => value !== null)
        return links.length === 0 ? (
          <span className="text-ink-muted">—</span>
        ) : (
          <span className="text-[13px] text-ink-secondary">{links.join(", ")}</span>
        )
      },
    },
    {
      id: "lastMessageAt",
      header: "Last activity",
      accessor: (row) => (
        <span className="whitespace-nowrap text-[13px] tabular-nums text-ink-muted">
          {formatEmailTimestamp(row.lastMessageAt)}
        </span>
      ),
    },
  ]
}

/** Email thread list: search, status filter, cursor pagination, compose. */
export default function EmailThreadsPage() {
  const access = useWorkspaceAccess()
  const channel = useChannel("email")
  const canSend = access.can("send_external") && channel.available
  const [rows, setRows] = useState<EmailThreadSummary[]>([])
  const [pagination, setPagination] = useState<{ nextCursor: string | null; limit: number }>({
    nextCursor: null,
    limit: 25,
  })
  const [cursor, setCursor] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const [status, setStatus] = useState("")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({ limit: "25" })
      if (cursor) qs.set("cursor", cursor)
      if (search.trim() !== "") qs.set("query", search.trim())
      if (status !== "") qs.set("status", status)
      const res = await apiFetchRaw<EmailThreadListResponse>(
        `/api/v1/email/threads?${qs.toString()}`,
      )
      setRows(res.data)
      setPagination(res.pagination)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load email threads.")
    } finally {
      setLoading(false)
    }
  }, [cursor, search, status])

  useEffect(() => {
    void load()
  }, [load])

  const columns = useMemo(() => threadColumns(), [])

  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader
        eyebrow="Engage"
        title="Email"
        description="Threads sent and received from your connected mailboxes."
        actions={
          canSend ? (
            <ActionLink href="/app/email/new" icon={PAGE_ICONS.edit}>
              Compose
            </ActionLink>
          ) : null
        }
      />

      <ChannelNotice channel="email" />

      <ListToolbar
        search={
          <SearchInput
            value={search}
            onChange={(value) => {
              setSearch(value)
              setCursor(null)
            }}
            placeholder="Search subjects…"
            label="Search email threads"
          />
        }
        extra={
          <>
            <Select
              value={status}
              onChange={(e) => {
                setStatus(e.currentTarget.value)
                setCursor(null)
              }}
              options={EMAIL_THREAD_STATUS_OPTIONS}
              aria-label="Filter by thread status"
              className="h-11 w-40 rounded-pill border-0 bg-surface-2 pl-4 font-semibold"
            />
            {error === null && rows.length > 0 ? (
              <Button type="button" variant="ghost" className="h-11" onClick={() => void load()}>
                Refresh
              </Button>
            ) : null}
          </>
        }
      />

      {error !== null ? (
        <Card>
          <ErrorState message={error} onRetry={() => void load()} />
        </Card>
      ) : (
        <DataTable
          rows={rows}
          columns={columns}
          getRowId={(row) => row.id}
          loading={loading}
          pagination={{ cursor, ...pagination }}
          onPageChange={(next) => setCursor(next)}
          empty={
            <EmptyState
              title="No email yet"
              description={
                channel.available
                  ? "Write your first message from here. Replies join the same conversation."
                  : channel.state
                    ? "Once a mailbox is connected, the emails you send from here show up in this list."
                    : "The emails of this workspace show up in this list."
              }
              action={
                canSend ? (
                  <ActionLink href="/app/email/new" icon={PAGE_ICONS.edit}>
                    Compose
                  </ActionLink>
                ) : undefined
              }
            />
          }
        />
      )}
    </div>
  )
}
