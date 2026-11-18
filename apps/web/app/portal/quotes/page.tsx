"use client"

import { Badge, EmptyState, ErrorState, Skeleton } from "@unsealed-crm/ui"
import {
  formatMoneyCents,
  formatPortalDate,
  listPortalQuotes,
  quoteTone,
  type PortalListResponse,
  type PortalQuote,
} from "../portal-client"
import { Card, PageHeader } from "@/components/page"
import { usePortalResource } from "../use-portal-resource"

/**
 * The customer's own quotes. Draft quotes are excluded by the API in SQL;
 * acceptance is a P1 write action (spec 45 §3) and is not offered here.
 */
export default function PortalQuotesPage() {
  const { data, error, loading, reload } = usePortalResource<PortalListResponse<PortalQuote>>(
    (signal) => listPortalQuotes(signal),
    [],
  )

  return (
    <div>
      <PageHeader title="Quotes" description="Quotes we have shared with you." />

      {loading ? (
        <div className="flex flex-col gap-3" aria-busy="true" aria-label="Loading quotes">
          <Skeleton className="h-[104px] w-full rounded-card" />
          <Skeleton className="h-[104px] w-full rounded-card" />
        </div>
      ) : error ? (
        <Card>
          <ErrorState message={error} onRetry={reload} />
        </Card>
      ) : !data || data.data.length === 0 ? (
        <Card>
          <EmptyState
            title="No quotes yet"
            description="Quotes appear here once we send them to you."
          />
        </Card>
      ) : (
        <ul className="flex flex-col gap-3">
          {data.data.map((quote) => (
            <li key={quote.id}>
              <Card as="article">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-[15px] font-semibold text-ink-primary">{quote.number}</p>
                      <Badge tone={quoteTone(quote.status)}>{quote.status}</Badge>
                    </div>
                    <p className="mt-0.5 text-[13px] text-ink-muted">
                      Valid until {formatPortalDate(quote.expiresAt)}
                    </p>
                  </div>
                  <p className="text-[28px] font-light leading-none tracking-[-0.03em] text-ink-primary">
                    {formatMoneyCents(quote.grandTotalCents, quote.currency)}
                  </p>
                </div>
                {quote.terms ? (
                  <p className="mt-4 whitespace-pre-line rounded-[16px] bg-surface-2 p-4 text-sm text-ink-secondary">
                    {quote.terms}
                  </p>
                ) : null}
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
