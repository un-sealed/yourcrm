"use client"

import Link from "next/link"
import { Badge, EmptyState, ErrorState, Skeleton } from "@unsealed-crm/ui"
import {
  formatPortalDate,
  listPortalTickets,
  ticketTone,
  type PortalListResponse,
  type PortalTicket,
} from "../portal-client"
import { Card, Icon, PAGE_ICONS, PageHeader } from "@/components/page"
import { usePortalResource } from "../use-portal-resource"

/**
 * The customer's own tickets.
 *
 * The support module owns the ticket tables and is wired into the portal
 * through a scoped reader port. Until an integrator binds it, this list is
 * legitimately empty — the portal reports "no tickets" rather than reading
 * anything unscoped.
 */
export default function PortalTicketsPage() {
  const { data, error, loading, reload } = usePortalResource<PortalListResponse<PortalTicket>>(
    (signal) => listPortalTickets(signal),
    [],
  )

  return (
    <div>
      <PageHeader title="Support tickets" description="Requests you have raised with us." />

      <Card className="p-2 md:p-2">
        {loading ? (
          <div className="flex flex-col gap-1" aria-busy="true" aria-label="Loading tickets">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-[68px] w-full rounded-[16px]" />
            ))}
          </div>
        ) : error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data || data.data.length === 0 ? (
          <EmptyState
            title="No tickets yet"
            description="When you raise a support request with us it will appear here."
          />
        ) : (
          <ul className="flex flex-col">
            {data.data.map((ticket) => (
              <li key={ticket.id} className="border-b border-border last:border-0">
                <Link
                  href={`/portal/tickets/${ticket.id}`}
                  className="group flex flex-col gap-2 rounded-[16px] px-4 py-3.5 transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-ink-primary group-hover:underline">
                      {ticket.subject}
                    </p>
                    <p className="text-[13px] text-ink-muted">
                      Updated {formatPortalDate(ticket.updatedAt ?? ticket.createdAt)}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <Badge tone={ticketTone(ticket.status)}>{ticket.status}</Badge>
                    <Icon className="hidden h-4 w-4 text-ink-muted sm:block">
                      {PAGE_ICONS.arrowRight}
                    </Icon>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}
