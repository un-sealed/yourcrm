"use client"

import { useCallback, useEffect, useState } from "react"
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Field,
  Select,
  Skeleton,
  TextField,
} from "@unsealed-crm/ui"
import { ApiError, apiFetchRaw } from "@/lib/api-client"
import { Card, CardHeader, Icon } from "@/components/page"
import { CodeBlock } from "./admin-kit"
import {
  auditChangedKeys,
  auditQueryString,
  DEFAULT_AUDIT_FILTERS,
  auditActor,
  describeAuditEvent,
  formatSettingsTimestamp,
  type AuditEvent,
  type AuditFilters,
  type Paginated,
} from "./types"

/**
 * Audit log viewer (spec 40, P0) — READ-ONLY.
 *
 * There is no edit, no delete and no bulk action here, and that is a
 * security property rather than an unfinished feature: `audit_events` is
 * append-only in the database (a trigger rejects UPDATE/DELETE/TRUNCATE),
 * the API exposes GET routes only, and the domain service has no mutating
 * method. A "fix this row" button could not be wired to anything.
 *
 * Pages append rather than replace, because the keyset cursor walks
 * backwards through time and losing the earlier page while investigating
 * an incident is exactly the wrong behaviour.
 */

const SOURCES = ["user", "automation", "ai", "integration", "mcp"]

export function AuditSection() {
  const [events, setEvents] = useState<AuditEvent[]>([])
  const [filters, setFilters] = useState<AuditFilters>(DEFAULT_AUDIT_FILTERS)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<string | null>(null)

  const load = useCallback(
    async (cursor: string | null) => {
      if (cursor === null) setLoading(true)
      else setLoadingMore(true)
      setError(null)
      try {
        const page = await apiFetchRaw<Paginated<AuditEvent>>(
          `/api/v1/settings/audit?${auditQueryString(filters, cursor)}`,
        )
        setEvents((current) => (cursor === null ? page.data : [...current, ...page.data]))
        setNextCursor(page.pagination.nextCursor)
      } catch (err) {
        setError(err instanceof ApiError ? err.message : "Could not load the audit log.")
      } finally {
        setLoading(false)
        setLoadingMore(false)
      }
    },
    [filters],
  )

  useEffect(() => {
    void load(null)
  }, [load])

  const update = (patch: Partial<AuditFilters>) =>
    setFilters((current) => ({ ...current, ...patch }))

  return (
    <Card aria-labelledby="audit-heading">
      <CardHeader
        id="audit-heading"
        title="Audit log"
        subtitle="Append-only record of every important change. Entries can be read and filtered, never edited or deleted."
        action={
          <span className="inline-flex h-8 items-center gap-1.5 rounded-pill bg-surface-2 px-3 text-[12px] font-semibold text-ink-secondary">
            <Icon className="h-3.5 w-3.5">
              <rect x="5" y="11" width="14" height="10" rx="2" />
              <path d="M8 11V7a4 4 0 0 1 8 0v4" />
            </Icon>
            Read-only
          </span>
        }
      />

      <div className="grid gap-3 rounded-[16px] bg-surface-2 p-4 sm:grid-cols-2 lg:grid-cols-[repeat(5,minmax(0,1fr))_auto] lg:items-end">
        <Field label="Object" htmlFor="audit-object">
          <TextField
            id="audit-object"
            value={filters.object}
            placeholder="membership"
            onChange={(e) => update({ object: e.currentTarget.value })}
          />
        </Field>
        <Field label="Action" htmlFor="audit-action">
          <TextField
            id="audit-action"
            value={filters.action}
            placeholder="settings.update"
            onChange={(e) => update({ action: e.currentTarget.value })}
          />
        </Field>
        <Field label="Source" htmlFor="audit-source">
          <Select
            id="audit-source"
            value={filters.source}
            options={[
              { value: "", label: "Any source" },
              ...SOURCES.map((source) => ({ value: source, label: source })),
            ]}
            onChange={(e) => update({ source: e.currentTarget.value })}
          />
        </Field>
        <Field label="From" htmlFor="audit-from">
          <TextField
            id="audit-from"
            type="date"
            value={filters.from}
            onChange={(e) => update({ from: e.currentTarget.value })}
          />
        </Field>
        <Field label="To" htmlFor="audit-to">
          <TextField
            id="audit-to"
            type="date"
            value={filters.to}
            onChange={(e) => update({ to: e.currentTarget.value })}
          />
        </Field>
        <Button variant="outline" onClick={() => setFilters(DEFAULT_AUDIT_FILTERS)}>
          Clear filters
        </Button>
      </div>

      <div className="mt-5">
        {loading ? (
          <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading audit log">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex gap-4">
                <Skeleton className="h-3 w-3 shrink-0 rounded-full" />
                <div className="flex flex-1 flex-col gap-2">
                  <Skeleton className="h-4 w-1/2" />
                  <Skeleton className="h-3 w-1/3" />
                </div>
              </div>
            ))}
          </div>
        ) : error !== null ? (
          <ErrorState message={error} onRetry={() => void load(null)} />
        ) : events.length === 0 ? (
          <EmptyState
            title="No audit entries match"
            description="Change a setting or clear the filters to see activity here."
          />
        ) : (
          <ol className="relative flex flex-col">
            {events.map((event) => {
              const changed = auditChangedKeys(event)
              const isOpen = expanded === event.id
              const who = auditActor(event)
              return (
                <li key={event.id} className="group relative flex gap-4 pb-5 last:pb-0">
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0 left-[5px] top-4 w-px bg-border group-last:hidden"
                  />
                  <span
                    aria-hidden="true"
                    className="relative mt-1.5 h-[11px] w-[11px] shrink-0 rounded-full bg-brand ring-4 ring-surface-1"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold text-ink-primary">
                          {describeAuditEvent(event)}
                        </div>
                        <div className="mt-0.5 break-all text-xs text-ink-muted">
                          <span className="tabular-nums">
                            {formatSettingsTimestamp(event.createdAt)}
                          </span>
                          {who === null ? "" : ` · ${who}`}
                          {event.correlationId === null ? "" : ` · request ${event.correlationId}`}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge tone="outline">{event.source}</Badge>
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-expanded={isOpen}
                          onClick={() => setExpanded(isOpen ? null : event.id)}
                        >
                          {isOpen ? "Hide detail" : "Show detail"}
                        </Button>
                      </div>
                    </div>
                    {isOpen ? (
                      <div className="mt-3 flex flex-col gap-2 text-xs">
                        <div className="text-ink-secondary">
                          {changed.length === 0
                            ? "No field-level diff recorded."
                            : `Changed: ${changed.join(", ")}`}
                        </div>
                        <CodeBlock>
                          {JSON.stringify({ before: event.before, after: event.after }, null, 2)}
                        </CodeBlock>
                      </div>
                    ) : null}
                  </div>
                </li>
              )
            })}
          </ol>
        )}
      </div>

      {nextCursor !== null ? (
        <div className="mt-5 flex justify-center border-t border-border pt-4">
          <Button variant="outline" disabled={loadingMore} onClick={() => void load(nextCursor)}>
            {loadingMore ? "Loading…" : "Load older entries"}
          </Button>
        </div>
      ) : null}
    </Card>
  )
}
