import { cn } from "@unsealed-crm/ui"

/**
 * Document-style body for sales documents (quotes, invoices): a header with
 * the number and key dates, an inset line-items table, and a totals block
 * whose final figure sits on the night surface. Pure presentation — every
 * figure is passed in already computed by the server; only the per-line
 * amount (quantity × unit price) is derived here.
 *
 * Kept local to the module on purpose (modules stay self-contained); the
 * invoices module carries an identical copy. Promote to `components/page.tsx`
 * if a third document type needs it.
 */

export type DocumentLine = {
  id: string
  description: string
  quantity: number
  unitAmountCents: number
}

export type DocumentTotalRow = {
  label: string
  value: string
  /** Strong rows (e.g. a pre-payment total) read heavier than adjustments. */
  strong?: boolean
}

export function DocumentSheet({
  kind,
  number,
  status,
  meta,
  lineItems,
  formatCents,
  rows,
  total,
  emptyLines,
  footer,
}: {
  kind: string
  number: string
  status?: React.ReactNode
  meta: { label: string; value: React.ReactNode }[]
  lineItems: DocumentLine[]
  formatCents: (cents: number) => string
  rows: DocumentTotalRow[]
  total: { label: string; value: string; badge?: React.ReactNode }
  emptyLines?: React.ReactNode
  footer?: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-6 pt-1">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-[13px] font-medium text-ink-muted">{kind}</p>
          <p className="mt-1 text-[34px] font-light leading-none tracking-[-0.03em] text-ink-primary">
            {number}
          </p>
        </div>
        {status}
      </header>

      <dl className="grid gap-3 rounded-[16px] bg-surface-2 p-4 sm:grid-cols-3">
        {meta.map((m) => (
          <div key={m.label} className="min-w-0">
            <dt className="text-[12px] text-ink-muted">{m.label}</dt>
            <dd className="mt-0.5 truncate text-sm font-semibold text-ink-primary">
              {m.value === null || m.value === undefined || m.value === "" ? (
                <span className="font-normal text-ink-muted">—</span>
              ) : (
                m.value
              )}
            </dd>
          </div>
        ))}
      </dl>

      <section aria-label="Line items">
        {lineItems.length === 0 ? (
          emptyLines
        ) : (
          <div className="overflow-x-auto rounded-[18px] border border-border">
            <table className="w-full min-w-[520px] text-left text-sm">
              <thead>
                <tr className="bg-surface-2 text-[12px] text-ink-muted">
                  <th scope="col" className="px-4 py-3 font-medium">
                    Item
                  </th>
                  <th scope="col" className="w-20 px-4 py-3 text-right font-medium">
                    Qty
                  </th>
                  <th scope="col" className="w-36 px-4 py-3 text-right font-medium">
                    Unit price
                  </th>
                  <th scope="col" className="w-36 px-4 py-3 text-right font-medium">
                    Amount
                  </th>
                </tr>
              </thead>
              <tbody>
                {lineItems.map((item, i) => (
                  <tr key={item.id} className="border-t border-border">
                    <td className="px-4 py-3.5">
                      <span className="flex items-center gap-3">
                        <span
                          aria-hidden="true"
                          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface-2 text-[11px] font-semibold tabular-nums text-ink-muted"
                        >
                          {i + 1}
                        </span>
                        <span className="font-medium text-ink-primary">{item.description}</span>
                      </span>
                    </td>
                    <td className="px-4 py-3.5 text-right tabular-nums text-ink-secondary">
                      {item.quantity}
                    </td>
                    <td className="px-4 py-3.5 text-right tabular-nums text-ink-secondary">
                      {formatCents(item.unitAmountCents)}
                    </td>
                    <td className="px-4 py-3.5 text-right font-semibold tabular-nums text-ink-primary">
                      {formatCents(item.quantity * item.unitAmountCents)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-label="Totals" className="flex justify-end">
        <div className="w-full max-w-sm">
          <dl className="flex flex-col">
            {rows.map((row) => (
              <div
                key={row.label}
                className="flex items-baseline justify-between gap-4 border-b border-border px-1 py-2.5 text-sm last:border-0"
              >
                <dt
                  className={cn(row.strong ? "font-semibold text-ink-primary" : "text-ink-muted")}
                >
                  {row.label}
                </dt>
                <dd
                  className={cn(
                    "tabular-nums",
                    row.strong ? "font-semibold text-ink-primary" : "text-ink-secondary",
                  )}
                >
                  {row.value}
                </dd>
              </div>
            ))}
          </dl>
          <div className="mt-3 flex items-center justify-between gap-4 rounded-[18px] bg-night px-5 py-4 text-night-ink">
            <span className="flex items-center gap-2 text-[13px] text-night-ink-muted">
              <span aria-hidden="true" className="h-2 w-2 rounded-full bg-volt" />
              {total.label}
              {total.badge}
            </span>
            <span className="text-[28px] font-light leading-none tracking-[-0.03em]">
              {total.value}
            </span>
          </div>
        </div>
      </section>

      {footer}
    </div>
  )
}
