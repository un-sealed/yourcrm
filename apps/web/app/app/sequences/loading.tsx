import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for the sequence list: preserves the layout. */
export default function SequencesLoading() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading sequences">
      <div className="flex items-center justify-between">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-9 w-32" />
      </div>
      <div className="flex flex-wrap gap-2">
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-9 w-40" />
      </div>
      <div className="flex flex-col gap-2">
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
      </div>
    </div>
  )
}
