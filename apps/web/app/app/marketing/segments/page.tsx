"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  BulkBar,
  Button,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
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
import type { MarketingSegment, MarketingSegmentsListResponse } from "../types"
import { useWorkspaceAccess } from "@/lib/use-me"

/** Saved segments list: search, delete, empty/error states. */
export default function MarketingSegmentsListPage() {
  const access = useWorkspaceAccess()
  const canCreate = access.can("create")
  const canDelete = access.can("delete")
  const [rows, setRows] = useState<MarketingSegment[]>([])
  const [pagination, setPagination] = useState<{ nextCursor: string | null; limit: number }>({
    nextCursor: null,
    limit: 25,
  })
  const [cursor, setCursor] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [working, setWorking] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({ limit: "25" })
      if (cursor) qs.set("cursor", cursor)
      if (search.trim() !== "") qs.set("query", search.trim())
      const res = await apiFetchRaw<MarketingSegmentsListResponse>(
        `/api/v1/marketing/segments?${qs.toString()}`,
      )
      setRows(res.data)
      setPagination(res.pagination)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load segments.")
    } finally {
      setLoading(false)
    }
  }, [cursor, search])

  useEffect(() => {
    void load()
  }, [load])

  const columns = useMemo<DataTableColumn<MarketingSegment>[]>(
    () => [
      {
        id: "name",
        header: "Segment",
        sortable: true,
        accessor: (row) => (
          <Link
            href={`/app/marketing/segments/${row.id}`}
            className="group inline-flex items-center gap-3 font-semibold text-ink-primary"
          >
            <Monogram name={row.name} size="sm" />
            <span className="group-hover:underline">{row.name}</span>
          </Link>
        ),
      },
      {
        id: "description",
        header: "Description",
        accessor: (row) =>
          row.description !== null ? (
            <span className="text-ink-secondary">{row.description}</span>
          ) : (
            <span className="text-ink-muted">—</span>
          ),
      },
      {
        id: "members",
        header: "Audience",
        align: "right",
        accessor: (row) =>
          row.memberCount === null ? (
            <span className="text-ink-muted">Not evaluated</span>
          ) : (
            <span className="font-semibold tabular-nums text-ink-primary">
              {row.memberCount.toLocaleString()}
            </span>
          ),
      },
    ],
    [],
  )

  const removeSelected = async () => {
    setWorking(true)
    try {
      for (const id of selectedIds) {
        await apiFetchRaw(`/api/v1/marketing/segments/${id}`, { method: "DELETE" })
      }
      setSelectedIds([])
      setConfirmDelete(false)
      await load()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not delete the selected segments.")
    } finally {
      setWorking(false)
    }
  }

  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader
        back={{ href: "/app/marketing", label: "Marketing" }}
        eyebrow="Engage"
        title="Segments"
        description="Saved audiences — filters over people that campaigns can target."
        actions={
          canCreate ? (
            <ActionLink href="/app/marketing/segments/new" icon={PAGE_ICONS.plus}>
              New segment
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
            placeholder="Search segments…"
            label="Search segments"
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
          ariaLabel="Marketing segments"
          selectable={canDelete}
          selectedIds={selectedIds}
          onSelectionChange={setSelectedIds}
          loading={loading}
          pagination={{ cursor, ...pagination }}
          onPageChange={(next) => setCursor(next)}
          empty={
            <EmptyState
              title="No segments yet"
              description="Build a segment — a saved filter over people — to target a campaign."
              action={
                canCreate ? (
                  <ActionLink href="/app/marketing/segments/new" icon={PAGE_ICONS.plus}>
                    New segment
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

      {canDelete ? (
        <BulkBar selectedCount={selectedIds.length} onClear={() => setSelectedIds([])}>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            onClick={() => setConfirmDelete(true)}
          >
            Delete
          </Button>
        </BulkBar>
      ) : null}

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete ${String(selectedIds.length)} segment(s)?`}
        description="A campaign already targeting a deleted segment keeps sending; new campaigns cannot pick it."
        confirmLabel="Delete"
        danger
        loading={working}
        onConfirm={() => void removeSelected()}
      />
    </div>
  )
}
