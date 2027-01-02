"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { cn } from "@unsealed-crm/ui"
import { formatMoney, relativeTime, stageLabel, stageTone } from "./format"

export type RecentDeal = {
  id: string
  name: string
  company: string | null
  amount: number | null
  currency: string
  stage: string
  updatedAt: string
}

const TONE_DOT = { good: "bg-good", bad: "bg-bad", open: "bg-ink-muted" } as const

/**
 * Recent deals, Finexy-style: an inset table with a tinted header row and
 * airy 60px rows. The whole row opens the deal; the name is the real link
 * so keyboard and screen-reader users get one stop per row.
 */
export function RecentDealsTable({ deals }: { deals: RecentDeal[] }) {
  const router = useRouter()
  const now = new Date()

  if (deals.length === 0) {
    return (
      <div className="rounded-[18px] bg-surface-2 px-6 py-12 text-center">
        <p className="text-sm font-semibold text-ink-primary">No deals yet</p>
        <p className="mt-1 text-sm text-ink-muted">Deals you create or update will show up here.</p>
        <Link
          href="/app/deals"
          className="mt-4 inline-flex h-10 items-center rounded-pill bg-brand px-5 text-sm font-semibold text-surface-1 hover:bg-brand-hover"
        >
          Go to deals
        </Link>
      </div>
    )
  }

  return (
    <div className="overflow-hidden rounded-[18px] border border-border">
      <table className="w-full table-fixed text-left text-sm">
        <thead>
          <tr className="bg-surface-2 text-[12px] text-ink-muted">
            <th scope="col" className="px-4 py-3 font-medium">
              Deal
            </th>
            <th scope="col" className="hidden w-[148px] px-4 py-3 font-medium sm:table-cell">
              Stage
            </th>
            <th scope="col" className="w-[118px] px-4 py-3 text-right font-medium">
              Amount
            </th>
            <th
              scope="col"
              className="hidden w-[104px] px-4 py-3 text-right font-medium md:table-cell"
            >
              Updated
            </th>
          </tr>
        </thead>
        <tbody>
          {deals.map((deal) => {
            const tone = stageTone(deal.stage)
            return (
              <tr
                key={deal.id}
                onClick={() => router.push(`/app/deals/${deal.id}`)}
                className="cursor-pointer border-t border-border transition-colors hover:bg-surface-2"
              >
                <td className="px-4 py-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      aria-hidden="true"
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface-2 text-[13px] font-semibold text-ink-primary ring-1 ring-border"
                    >
                      {(deal.company ?? deal.name).charAt(0).toUpperCase()}
                    </span>
                    <div className="min-w-0">
                      <Link
                        href={`/app/deals/${deal.id}`}
                        onClick={(e) => e.stopPropagation()}
                        className="block truncate font-semibold text-ink-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong"
                      >
                        {deal.name}
                      </Link>
                      <p className="truncate text-[12px] text-ink-muted">
                        {deal.company ?? "No company"}
                      </p>
                    </div>
                  </div>
                </td>
                <td className="hidden px-4 py-3 sm:table-cell">
                  <span className="inline-flex items-center gap-2 rounded-pill bg-surface-2 px-2.5 py-1 text-[12px] font-medium text-ink-secondary">
                    <span
                      aria-hidden="true"
                      className={cn("h-1.5 w-1.5 rounded-full", TONE_DOT[tone])}
                    />
                    {stageLabel(deal.stage)}
                  </span>
                </td>
                <td className="px-4 py-3 text-right font-semibold tabular-nums text-ink-primary">
                  {deal.amount === null ? (
                    <span className="font-normal text-ink-muted">—</span>
                  ) : (
                    formatMoney(deal.amount, deal.currency)
                  )}
                </td>
                <td className="hidden whitespace-nowrap px-4 py-3 text-right text-[13px] text-ink-muted md:table-cell">
                  {relativeTime(deal.updatedAt, now)}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
