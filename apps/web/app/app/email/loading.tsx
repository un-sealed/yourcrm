import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for the email thread list: header, toolbar, inset table. */
export default function EmailLoading() {
  return (
    <div className="mx-auto max-w-[1440px]" aria-busy="true" aria-label="Loading email threads">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-5 pt-1">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-10 w-36" />
          <Skeleton className="h-4 w-72" />
        </div>
        <Skeleton className="h-11 w-32 rounded-pill" />
      </div>
      <Skeleton className="mb-4 h-16 w-full rounded-card" />
      <div className="flex flex-col gap-2 rounded-card bg-surface-1 p-2 shadow-card">
        <Skeleton className="h-11 w-full rounded-[14px]" />
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <Skeleton key={i} className="h-[52px] w-full rounded-[14px]" />
        ))}
      </div>
    </div>
  )
}
