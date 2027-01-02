import { cn } from "@unsealed-crm/ui"
import { amountNumber, formatMoney, stageLabel, type Deal } from "./deals-lib"

/**
 * Deal stage as dot + label chip (docs/design/DASHBOARD-REDESIGN.md §3,
 * "Table"): won/lost wear the status tokens, every open stage stays muted.
 * The label always carries the meaning — colour is never on its own.
 */
export function StageChip({ stage, className }: { stage: string; className?: string }) {
  const tone = stage === "won" ? "good" : stage === "lost" ? "bad" : "open"
  return (
    <span
      className={cn(
        "inline-flex h-7 items-center gap-2 whitespace-nowrap rounded-pill px-2.5 text-[12px] font-semibold",
        tone === "good" && "bg-good-soft text-good",
        tone === "bad" && "bg-bad-soft text-bad",
        tone === "open" && "bg-surface-2 text-ink-secondary",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "h-1.5 w-1.5 rounded-full",
          tone === "good" && "bg-good",
          tone === "bad" && "bg-bad",
          tone === "open" && "bg-ink-muted",
        )}
      />
      {stageLabel(stage)}
    </span>
  )
}

/**
 * Sum of deal amounts for a board column header. Amounts are summed per
 * currency (never converted), so a mixed column reads "$1,200 + €300".
 */
export function sumAmounts(deals: Pick<Deal, "amount" | "currency">[]): string | null {
  const byCurrency = new Map<string, number>()
  for (const deal of deals) {
    const num = amountNumber(deal.amount)
    if (num === null) continue
    const key = deal.currency || "USD"
    byCurrency.set(key, (byCurrency.get(key) ?? 0) + num)
  }
  if (byCurrency.size === 0) return null
  return [...byCurrency.entries()].map(([cur, sum]) => formatMoney(sum, cur)).join(" + ")
}
