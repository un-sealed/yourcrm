import { Skeleton } from "@unsealed-crm/ui"

/** App-shell loading state: a page header, a toolbar strip and a content card. */
export default function AppLoading() {
  return (
    <div className="mx-auto flex max-w-[1440px] flex-col gap-4" aria-busy="true">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-5 pt-1">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-10 w-56" />
          <Skeleton className="h-4 w-80 max-w-full" />
        </div>
        <Skeleton className="h-11 w-36 rounded-pill" />
      </div>
      <Skeleton className="h-16 w-full rounded-card" />
      <div className="flex flex-col gap-2 rounded-card bg-surface-1 p-2 shadow-card">
        <Skeleton className="h-11 w-full rounded-[14px]" />
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-[52px] w-full rounded-ctl" />
        ))}
      </div>
    </div>
  )
}
