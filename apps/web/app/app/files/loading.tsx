import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for the files workspace: header, the card for adding files, toolbar and grid. */
export default function FilesLoading() {
  return (
    <div className="mx-auto max-w-[1440px]" aria-busy="true" aria-label="Loading files">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-5 pt-1">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-10 w-48" />
          <Skeleton className="h-4 w-80 max-w-full" />
        </div>
        <Skeleton className="h-11 w-36 rounded-pill" />
      </div>
      <Skeleton className="mb-4 h-32 w-full rounded-card" />
      <Skeleton className="mb-4 h-16 w-full rounded-card" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        <Skeleton className="h-[148px] rounded-card" />
        <Skeleton className="h-[148px] rounded-card" />
        <Skeleton className="h-[148px] rounded-card" />
        <Skeleton className="h-[148px] rounded-card" />
      </div>
    </div>
  )
}
