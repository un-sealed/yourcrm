import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for the pipelines list: page header, toolbar card and table card. */
export default function PipelinesLoading() {
  return (
    <div
      className="mx-auto flex max-w-[1440px] flex-col gap-4"
      aria-busy="true"
      aria-label="Loading pipelines"
    >
      <div className="flex flex-wrap items-end justify-between gap-4 pb-1 pt-1">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-10 w-52" />
          <Skeleton className="h-4 w-80 max-w-full" />
        </div>
        <Skeleton className="h-11 w-36 rounded-pill" />
      </div>
      <div className="flex items-center gap-2.5 rounded-card bg-surface-1 p-2.5 shadow-card">
        <Skeleton className="h-11 w-full max-w-md rounded-pill" />
        <Skeleton className="ml-auto h-11 w-28 rounded-pill" />
      </div>
      <div className="flex flex-col gap-1 rounded-card bg-surface-1 p-2.5 shadow-card">
        <Skeleton className="h-11 w-full rounded-[16px]" />
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="flex h-[60px] items-center gap-3 px-3">
            <Skeleton className="h-8 w-8 rounded-full" />
            <Skeleton className="h-4 w-48" />
            <Skeleton className="ml-auto h-4 w-24" />
            <Skeleton className="h-6 w-16 rounded-pill" />
          </div>
        ))}
      </div>
    </div>
  )
}
