import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for a sequence detail page: hero, stat tiles, steps + side column. */
export default function SequenceDetailLoading() {
  return (
    <div
      className="mx-auto flex max-w-[1440px] flex-col gap-4"
      aria-busy="true"
      aria-label="Loading sequence"
    >
      <Skeleton className="h-8 w-28 rounded-pill" />
      <Skeleton className="h-[200px] w-full rounded-card" />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-[132px] rounded-card" />
        ))}
      </div>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Skeleton className="h-[420px] rounded-card" />
        <div className="flex flex-col gap-4">
          <Skeleton className="h-[240px] rounded-card" />
          <Skeleton className="h-[280px] rounded-card" />
        </div>
      </div>
    </div>
  )
}
