"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  Badge,
  DataTable,
  EmptyState,
  ErrorState,
  Select,
  type DataTableColumn,
} from "@unsealed-crm/ui"
import { ApiError, apiFetchRaw } from "@/lib/api-client"
import { ActionLink, Card, ListToolbar, Monogram, PAGE_ICONS, PageHeader } from "@/components/page"
import {
  CS_LIFECYCLE_OPTIONS,
  formatCurrency,
  formatDate,
  lifecycleTone,
  type CsAccount,
  type CsAccountListResponse,
} from "./types"
import { HealthChip } from "./_components/health"
import { useWorkspaceAccess } from "@/lib/use-me"

const LIFECYCLE_FILTER_OPTIONS = [{ value: "", label: "All stages" }, ...CS_LIFECYCLE_OPTIONS]

function accountColumns(): DataTableColumn<CsAccount>[] {
  return [
    {
      id: "company",
      header: "Account",
      accessor: (row) => (
        <Link
          href={`/app/customer-success/${row.id}`}
          className="group inline-flex items-center gap-3 font-semibold text-ink-primary"
        >
          <Monogram name={row.companyId} size="sm" />
          <span className="group-hover:underline">{row.companyId}</span>
        </Link>
      ),
    },
    {
      id: "lifecycleStage",
      header: "Lifecycle",
      accessor: (row) => (
        <Badge tone={lifecycleTone(row.lifecycleStage)}>
          {row.lifecycleStage.replace("_", " ")}
        </Badge>
      ),
    },
    {
      id: "health",
      header: "Health",
      accessor: (row) => <HealthChip score={row.latestHealthScore?.score} size="sm" />,
    },
    {
      id: "arr",
      header: "ARR",
      align: "right",
      accessor: (row) => (
        <span className="tabular-nums text-ink-primary">{formatCurrency(row.arr)}</span>
      ),
    },
    {
      id: "renewalDate",
      header: "Renewal",
      sortable: true,
      accessor: (row) => (
        <span className="tabular-nums text-ink-secondary">{formatDate(row.renewalDate)}</span>
      ),
    },
  ]
}

export default function CustomerSuccessListPage() {
  const access = useWorkspaceAccess()
  const canCreate = access.can("create")
  const [rows, setRows] = useState<CsAccount[]>([])
  const [pagination, setPagination] = useState<{ nextCursor: string | null; limit: number }>({
    nextCursor: null,
    limit: 25,
  })
  const [cursor, setCursor] = useState<string | null>(null)
  const [lifecycleStage, setLifecycleStage] = useState("")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({ limit: "25" })
      if (cursor) qs.set("cursor", cursor)
      if (lifecycleStage) qs.set("lifecycleStage", lifecycleStage)
      const res = await apiFetchRaw<CsAccountListResponse>(
        `/api/v1/customer-success/accounts?${qs.toString()}`,
      )
      setRows(res.data)
      setPagination(res.pagination)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load customer success accounts.")
    } finally {
      setLoading(false)
    }
  }, [cursor, lifecycleStage])

  useEffect(() => {
    void load()
  }, [load])

  const columns = useMemo(() => accountColumns(), [])

  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader
        eyebrow="Service"
        title="Customer success"
        description="Account health, lifecycle and renewals for the customers you look after."
        actions={
          canCreate ? (
            <ActionLink href="/app/customer-success/new" icon={PAGE_ICONS.plus}>
              New account
            </ActionLink>
          ) : null
        }
      />

      <ListToolbar
        search={
          <Select
            aria-label="Filter by lifecycle stage"
            value={lifecycleStage}
            onChange={(e) => {
              setLifecycleStage(e.currentTarget.value)
              setCursor(null)
            }}
            options={LIFECYCLE_FILTER_OPTIONS}
            className="h-11 rounded-pill"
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
          loading={loading}
          pagination={{ cursor, ...pagination }}
          onPageChange={(next) => setCursor(next)}
          empty={
            <EmptyState
              title="No customer success accounts yet"
              description="Add your first account to start tracking health and renewals."
              action={
                canCreate ? (
                  <ActionLink href="/app/customer-success/new" icon={PAGE_ICONS.plus}>
                    New account
                  </ActionLink>
                ) : null
              }
            />
          }
        />
      )}
    </div>
  )
}
