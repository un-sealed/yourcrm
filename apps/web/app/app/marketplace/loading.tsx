import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for the marketplace: header, installed card, then the app gallery. */
export default function MarketplaceLoading() {
  return (
    <div
      className="mx-auto flex max-w-[1440px] flex-col gap-4"
      aria-busy="true"
      aria-label="Loading marketplace"
    >
      <div className="flex flex-wrap items-end justify-between gap-4 pb-5 pt-1">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-10 w-56" />
          <Skeleton className="h-4 w-full max-w-xl" />
        </div>
        <Skeleton className="h-11 w-28 rounded-pill" />
      </div>
      <div className="flex flex-col gap-4 rounded-card bg-surface-1 p-5 shadow-card md:p-6">
        <Skeleton className="h-5 w-28" />
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <Skeleton className="h-[76px] rounded-[16px]" />
          <Skeleton className="h-[76px] rounded-[16px]" />
        </div>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {[0, 1, 2, 3, 4, 5].map((key) => (
          <Skeleton key={key} className="h-[208px] w-full rounded-card" />
        ))}
      </div>
    </div>
  )
}
