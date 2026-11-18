import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for the dashboard detail page: header, widget grid, side card. */
export default function DashboardDetailLoading() {
  return (
    <div
      className="mx-auto flex max-w-[1440px] flex-col gap-4"
      aria-busy="true"
      aria-label="Loading dashboard"
    >
      <Skeleton className="h-8 w-28 rounded-pill" />
      <Skeleton className="h-10 w-72" />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="grid grid-cols-12 gap-4">
          <Skeleton className="col-span-12 h-[208px] rounded-card sm:col-span-4" />
          <Skeleton className="col-span-12 h-[208px] rounded-card sm:col-span-8" />
          <Skeleton className="col-span-12 h-[208px] rounded-card" />
        </div>
        <Skeleton className="h-[280px] rounded-card" />
      </div>
    </div>
  )
}
