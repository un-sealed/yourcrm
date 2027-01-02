"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Badge, Button, EmptyState, ErrorState, Select, Skeleton } from "@unsealed-crm/ui"
import { ApiError, apiFetchRaw } from "@/lib/api-client"
import {
  ActionLink,
  Card,
  Icon,
  ListToolbar,
  Monogram,
  PAGE_ICONS,
  PageHeader,
  SearchInput,
} from "@/components/page"
import {
  DEFAULT_SEQUENCE_FILTERS,
  formatSequenceTimestamp,
  sequenceQueryString,
  sequenceStatusTone,
  SEQUENCE_STATUS_LABELS,
  SEQUENCE_STATUSES,
  type Sequence,
  type SequenceFilters,
  type SequenceListResponse,
} from "./types"
import { useWorkspaceAccess } from "@/lib/use-me"

/**
 * Sequence list (spec 47 §4, P0).
 *
 * Search, status filter, cursor pagination, and the loading, empty and
 * error states every page owes the user. Activating and pausing happen on
 * the detail page, next to the steps they affect — a one-click "activate"
 * in a list is how somebody starts emailing three hundred people by
 * accident.
 */
export default function SequencesListPage() {
  const access = useWorkspaceAccess()
  const canCreate = access.can("create")
  const [rows, setRows] = useState<Sequence[]>([])
  const [pagination, setPagination] = useState<{ nextCursor: string | null; limit: number }>({
    nextCursor: null,
    limit: 25,
  })
  const [cursor, setCursor] = useState<string | null>(null)
  const [filters, setFilters] = useState<SequenceFilters>(DEFAULT_SEQUENCE_FILTERS)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await apiFetchRaw<SequenceListResponse>(
        `/api/v1/sequences?${sequenceQueryString(filters, cursor)}`,
      )
      setRows(res.data)
      setPagination(res.pagination)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load your sequences.")
    } finally {
      setLoading(false)
    }
  }, [cursor, filters])

  useEffect(() => {
    void load()
  }, [load])

  const updateFilters = (patch: Partial<SequenceFilters>) => {
    setCursor(null)
    setFilters((current) => ({ ...current, ...patch }))
  }

  const filtered = filters.query !== "" || filters.status !== ""

  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader
        eyebrow="Engage"
        title="Sequences"
        description="Multi-step outreach that stops the moment somebody replies."
        actions={
          canCreate ? (
            <ActionLink href="/app/sequences/new" icon={PAGE_ICONS.plus}>
              New sequence
            </ActionLink>
          ) : null
        }
      />

      <ListToolbar
        search={
          <SearchInput
            value={filters.query}
            onChange={(value) => updateFilters({ query: value })}
            placeholder="Search by name"
            label="Search sequences"
          />
        }
        extra={
          <Select
            aria-label="Filter by status"
            className="h-11 w-44 rounded-pill border-0 bg-surface-2 pl-4 font-semibold"
            value={filters.status}
            onChange={(e) =>
              updateFilters({ status: e.currentTarget.value as SequenceFilters["status"] })
            }
            options={[
              { value: "", label: "All statuses" },
              ...SEQUENCE_STATUSES.map((status) => ({
                value: status,
                label: SEQUENCE_STATUS_LABELS[status],
              })),
            ]}
          />
        }
      />

      {error !== null ? (
        <Card>
          <ErrorState message={error} onRetry={() => void load()} />
        </Card>
      ) : loading && rows.length === 0 ? (
        <Card
          className="flex flex-col gap-2 p-3 md:p-3"
          aria-busy="true"
          aria-label="Loading sequences"
        >
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-[72px] w-full rounded-[16px]" />
          ))}
        </Card>
      ) : rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={<SequenceIcon className="h-6 w-6" />}
            title={filtered ? "No matching sequences" : "No sequences yet"}
            description={
              filtered
                ? "Try a different search or clear the status filter."
                : "A sequence is an ordered list of emails, tasks and waits. Build one, activate it, then enrol people — it stops on its own when they reply."
            }
            action={
              canCreate ? (
                <ActionLink href="/app/sequences/new" icon={PAGE_ICONS.plus}>
                  Create your first sequence
                </ActionLink>
              ) : null
            }
          />
        </Card>
      ) : (
        <Card className="p-2 md:p-2">
          <ul className="flex flex-col">
            {rows.map((sequence) => (
              <li key={sequence.id}>
                <Link
                  href={`/app/sequences/${sequence.id}`}
                  className="group flex flex-col gap-2 rounded-[16px] px-3 py-3.5 transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong sm:flex-row sm:items-center sm:gap-4"
                >
                  <span className="flex min-w-0 flex-1 items-center gap-3">
                    <Monogram name={sequence.name} size="md" />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="truncate font-semibold text-ink-primary group-hover:underline">
                          {sequence.name}
                        </span>
                        <Badge tone={sequenceStatusTone(sequence.status)}>
                          {SEQUENCE_STATUS_LABELS[sequence.status] ?? sequence.status}
                        </Badge>
                        {sequence.exitOnReply ? <Badge tone="outline">Stops on reply</Badge> : null}
                      </span>
                      <span className="truncate text-sm text-ink-muted">
                        {sequence.description ?? "No description"}
                      </span>
                    </span>
                  </span>
                  <span className="shrink-0 pl-[52px] text-[13px] text-ink-muted sm:pl-0">
                    Last enrolment {formatSequenceTimestamp(sequence.lastEnrolledAt)}
                  </span>
                  <Icon className="hidden h-4 w-4 shrink-0 text-ink-muted transition-colors group-hover:text-ink-primary sm:block">
                    {PAGE_ICONS.arrowRight}
                  </Icon>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {!error && (pagination.nextCursor || cursor) ? (
        <div className="mt-4 flex items-center justify-between">
          <Button variant="outline" size="sm" disabled={!cursor} onClick={() => setCursor(null)}>
            Newest
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!pagination.nextCursor}
            onClick={() => setCursor(pagination.nextCursor)}
          >
            Older
          </Button>
        </div>
      ) : null}
    </div>
  )
}

/** Three stacked step dots on a guide line — the sequence glyph. */
function SequenceIcon({ className }: { className?: string }) {
  return (
    <Icon className={className}>
      <circle cx="6" cy="5" r="2" />
      <circle cx="6" cy="12" r="2" />
      <circle cx="6" cy="19" r="2" />
      <path d="M6 7v3M6 14v3M11 5h9M11 12h9M11 19h6" />
    </Icon>
  )
}
