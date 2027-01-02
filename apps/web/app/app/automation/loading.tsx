import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for the automation list: header, toolbar card, table. */
export default function AutomationLoading() {
  return (
    <div className="mx-auto max-w-[1440px]" aria-busy="true" aria-label="Loading automations">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-5 pt-1">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-10 w-56" />
          <Skeleton className="h-4 w-80 max-w-full" />
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-11 w-32 rounded-pill" />
          <Skeleton className="h-11 w-44 rounded-pill" />
        </div>
      </div>
      <Skeleton className="mb-4 h-16 w-full rounded-card" />
      <div className="flex flex-col gap-2 rounded-card bg-surface-1 p-4 shadow-card">
        <Skeleton className="h-11 w-full" />
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-[52px] w-full" />
        ))}
      </div>
    </div>
  )
}
