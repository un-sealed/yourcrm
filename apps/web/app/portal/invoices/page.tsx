"use client"

import { Badge, EmptyState, ErrorState, Skeleton } from "@unsealed-crm/ui"
import {
  formatMoneyCents,
  formatPortalDate,
  invoiceTone,
  listPortalInvoices,
  type PortalInvoice,
  type PortalListResponse,
} from "../portal-client"
import { Card, PageHeader } from "@/components/page"
import { usePortalResource } from "../use-portal-resource"

/**
 * The customer's own invoices.
 *
 * The API returns only invoices inside this identity's access grants, and
 * only those in a customer-visible status — drafts and voided invoices are
 * excluded in SQL, not here. Amounts arrive as integer minor units.
 */
export default function PortalInvoicesPage() {
  const { data, error, loading, reload } = usePortalResource<PortalListResponse<PortalInvoice>>(
    (signal) => listPortalInvoices(signal),
    [],
  )

  return (
    <div>
      <PageHeader title="Invoices" description="Everything billed to your account." />

      <Card className="p-2 md:p-2">
        {loading ? (
          <div className="flex flex-col gap-1" aria-busy="true" aria-label="Loading invoices">
            <Skeleton className="h-11 w-full rounded-[14px]" />
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-[60px] w-full rounded-ctl" />
            ))}
          </div>
        ) : error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data || data.data.length === 0 ? (
          <EmptyState
            title="No invoices yet"
            description="Invoices appear here as soon as they are issued to you."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <caption className="sr-only">Your invoices</caption>
              <thead>
                <tr className="bg-surface-2 text-left text-[12px] font-medium text-ink-muted [&>th:first-child]:rounded-l-[14px] [&>th:last-child]:rounded-r-[14px]">
                  <th scope="col" className="px-4 py-3 font-medium">
                    Invoice
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Due
                  </th>
                  <th scope="col" className="px-4 py-3 font-medium">
                    Status
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">
                    Total
                  </th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">
                    Outstanding
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.data.map((invoice) => (
                  <tr key={invoice.id} className="h-[60px] border-b border-border last:border-0">
                    <td className="px-4 py-2 font-semibold text-ink-primary">{invoice.number}</td>
                    <td className="px-4 py-2 tabular-nums text-ink-secondary">
                      {formatPortalDate(invoice.dueDate)}
                    </td>
                    <td className="px-4 py-2">
                      <Badge tone={invoiceTone(invoice)}>
                        {invoice.overdue && invoice.status !== "paid" ? "overdue" : invoice.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-2 text-right font-semibold tabular-nums text-ink-primary">
                      {formatMoneyCents(invoice.totalCents, invoice.currency)}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums text-ink-secondary">
                      {formatMoneyCents(invoice.balanceDueCents, invoice.currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  )
}
