import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for import/export: header, job table beside the create cards. */
export default function ImportExportLoading() {
  return (
    <div
      className="mx-auto max-w-[1440px]"
      aria-busy="true"
      aria-label="Loading import/export jobs"
    >
      <div className="flex flex-wrap items-end justify-between gap-4 pb-5 pt-1">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-10 w-48" />
          <Skeleton className="h-4 w-80 max-w-full" />
        </div>
      </div>
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div>
          <Skeleton className="mb-4 h-16 w-full rounded-card" />
          <Skeleton className="h-[420px] w-full rounded-card" />
        </div>
        <div className="flex flex-col gap-4">
          <Skeleton className="h-[260px] w-full rounded-card" />
          <Skeleton className="h-[200px] w-full rounded-card" />
          <Skeleton className="h-[220px] w-full rounded-card" />
        </div>
      </div>
    </div>
  )
}
