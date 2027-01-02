import { Skeleton } from "@unsealed-crm/ui"

/** Portal loading skeleton: page header, then a list card. */
export default function PortalLoading() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading">
      <div className="flex flex-col gap-2 pb-5 pt-1">
        <Skeleton className="h-10 w-56" />
        <Skeleton className="h-4 w-64" />
      </div>
      <div className="flex flex-col gap-1 rounded-card bg-surface-1 p-2 shadow-card">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-[68px] w-full rounded-[16px]" />
        ))}
      </div>
    </div>
  )
}
