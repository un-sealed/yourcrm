import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for the unified inbox: header, filter strip, two panes. */
export default function InboxLoading() {
  return (
    <div className="mx-auto max-w-[1440px]" aria-busy="true" aria-label="Loading inbox">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-5 pt-1">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-10 w-40" />
          <Skeleton className="h-4 w-64" />
        </div>
        <Skeleton className="h-11 w-40 rounded-pill" />
      </div>
      <Skeleton className="mb-4 h-16 w-full rounded-card" />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,420px)_minmax(0,1fr)]">
        <div className="flex flex-col gap-2 rounded-card bg-surface-1 p-2 shadow-card">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <Skeleton key={i} className="h-[76px] w-full rounded-[18px]" />
          ))}
        </div>
        <Skeleton className="hidden h-[440px] rounded-card lg:block" />
      </div>
    </div>
  )
}
