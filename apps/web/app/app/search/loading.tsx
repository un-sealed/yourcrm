import { Skeleton } from "@unsealed-crm/ui"
import { ResultsSkeleton } from "./_components/results-skeleton"

/** Loading skeleton for global search: header, search card, grouped result cards. */
export default function SearchLoading() {
  return (
    <div
      className="mx-auto flex max-w-[1440px] flex-col gap-4"
      aria-busy="true"
      aria-label="Loading search"
    >
      <div className="flex flex-col gap-2 pb-1 pt-1">
        <Skeleton className="h-3.5 w-20" />
        <Skeleton className="h-10 w-40" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      <div className="rounded-card bg-surface-1 p-3 shadow-card">
        <div className="flex flex-col gap-2.5 md:flex-row">
          <Skeleton className="h-14 flex-1 rounded-pill" />
          <Skeleton className="h-14 w-full rounded-pill md:w-60" />
        </div>
        <Skeleton className="mx-2 mt-2.5 h-3 w-56" />
      </div>
      <ResultsSkeleton />
    </div>
  )
}
