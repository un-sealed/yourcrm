import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for the activities list: header, toolbar card, table card. */
export default function ActivitiesLoading() {
  return (
    <div
      className="mx-auto flex max-w-[1440px] flex-col gap-4"
      aria-busy="true"
      aria-label="Loading activities"
    >
      <div className="flex flex-wrap items-end justify-between gap-4 pb-1 pt-1">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-24 rounded-pill" />
          <Skeleton className="h-10 w-40 rounded-pill" />
          <Skeleton className="h-4 w-72 rounded-pill" />
        </div>
        <Skeleton className="h-11 w-32 rounded-pill" />
      </div>
      <Skeleton className="h-16 w-full rounded-card" />
      <div className="flex flex-col gap-2 rounded-card bg-surface-1 p-4 shadow-card">
        <Skeleton className="h-11 w-full rounded-ctl" />
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-[52px] w-full rounded-ctl" />
        ))}
      </div>
    </div>
  )
}
