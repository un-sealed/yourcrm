import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for the company detail page: hero card, tabbed main card, side facts. */
export default function CompanyDetailLoading() {
  return (
    <div
      className="mx-auto flex max-w-[1440px] flex-col gap-4"
      aria-busy="true"
      aria-label="Loading company"
    >
      <Skeleton className="h-8 w-32 rounded-pill" />
      <Skeleton className="h-[220px] w-full rounded-card" />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Skeleton className="h-[420px] rounded-card" />
        <div className="flex flex-col gap-4">
          <Skeleton className="h-[260px] rounded-card" />
          <Skeleton className="h-[140px] rounded-card" />
        </div>
      </div>
    </div>
  )
}
