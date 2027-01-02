"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  Badge,
  DataTable,
  EmptyState,
  ErrorState,
  Select,
  Skeleton,
  type DataTableColumn,
} from "@unsealed-crm/ui"
import { ApiError, apiFetchRaw } from "@/lib/api-client"
import {
  ActionLink,
  Card,
  ListToolbar,
  Monogram,
  PAGE_ICONS,
  PageHeader,
  SearchInput,
} from "@/components/page"
import {
  CAMPAIGN_STATUS_LABEL,
  CAMPAIGN_STATUS_TONE,
  MARKETING_CAMPAIGN_STATUSES,
  type MarketingCampaign,
  type MarketingCampaignsListResponse,
} from "../types"
import { useWorkspaceAccess } from "@/lib/use-me"

/** Campaign list: search, status filter, empty/error states. */
export default function MarketingCampaignsListPage() {
  const access = useWorkspaceAccess()
  const canCreate = access.can("create")
  const [rows, setRows] = useState<MarketingCampaign[]>([])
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
      const res = await apiFetchRaw<MarketingCampaignsListResponse>(
        `/api/v1/marketing/campaigns?${qs.toString()}`,
      )
      setRows(res.data)
      setPagination(res.pagination)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load campaigns.")
    } finally {
      setLoading(false)
    }
  }, [cursor, search, status])

  useEffect(() => {
    void load()
  }, [load])

  const columns = useMemo<DataTableColumn<MarketingCampaign>[]>(
    () => [
      {
        id: "name",
        header: "Campaign",
        sortable: true,
        accessor: (row) => (
          <Link
            href={`/app/marketing/campaigns/${row.id}`}
            className="group inline-flex items-center gap-3 font-semibold text-ink-primary"
          >
            <Monogram name={row.name} size="sm" />
            <span className="group-hover:underline">{row.name}</span>
          </Link>
        ),
      },
      {
        id: "subject",
        header: "Subject",
        accessor: (row) => <span className="text-ink-secondary">{row.subject}</span>,
      },
      {
        id: "status",
        header: "Status",
        accessor: (row) => (
          <Badge tone={CAMPAIGN_STATUS_TONE[row.status]}>{CAMPAIGN_STATUS_LABEL[row.status]}</Badge>
        ),
      },
      {
        id: "recipients",
        header: "Sent / Recipients",
        align: "right",
        accessor: (row) => (
          <span className="tabular-nums text-ink-secondary">
            <span className="font-semibold text-ink-primary">{row.sentCount.toLocaleString()}</span>
            {" / "}
            {row.recipientCount.toLocaleString()}
          </span>
        ),
      },
    ],
    [],
  )

  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader
        back={{ href: "/app/marketing", label: "Marketing" }}
        eyebrow="Engage"
        title="Campaigns"
        description="Email sent to a segment — drafted, scheduled, then delivered to people who consented."
        actions={
          canCreate ? (
            <ActionLink href="/app/marketing/campaigns/new" icon={PAGE_ICONS.plus}>
              New campaign
            </ActionLink>
          ) : null
        }
      />

      <ListToolbar
        search={
          <SearchInput
            value={search}
            onChange={(value) => {
              setSearch(value)
              setCursor(null)
            }}
            placeholder="Search campaigns…"
            label="Search campaigns"
          />
        }
        extra={
          <Select
            aria-label="Filter by status"
            className="h-11 w-48 rounded-pill border-transparent bg-surface-2 text-[13px] font-semibold"
            value={status}
            onChange={(event) => {
              setStatus(event.currentTarget.value)
              setCursor(null)
            }}
            options={[
              { value: "", label: "All statuses" },
              ...MARKETING_CAMPAIGN_STATUSES.map((value) => ({
                value,
                label: CAMPAIGN_STATUS_LABEL[value],
              })),
            ]}
          />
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
          ariaLabel="Campaigns"
          loading={loading}
          pagination={{ cursor, ...pagination }}
          onPageChange={(next) => setCursor(next)}
          empty={
            <EmptyState
              title="No campaigns yet"
              description="Create a campaign, pick a segment to target, and send when ready."
              action={
                canCreate ? (
                  <ActionLink href="/app/marketing/campaigns/new" icon={PAGE_ICONS.plus}>
                    New campaign
                  </ActionLink>
                ) : null
              }
            />
          }
        />
      )}

      {loading && rows.length === 0 && error === null ? (
        <div className="mt-2 flex flex-col gap-2" aria-hidden="true">
          <Skeleton className="h-12 w-full rounded-[16px]" />
          <Skeleton className="h-12 w-full rounded-[16px]" />
        </div>
      ) : null}
    </div>
  )
}
