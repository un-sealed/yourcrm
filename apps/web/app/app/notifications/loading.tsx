import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for the notification center: header, then the feed card. */
export default function NotificationsLoading() {
  return (
    <div
      className="mx-auto flex max-w-[1440px] flex-col gap-4"
      aria-busy="true"
      aria-label="Loading notifications"
    >
      <div className="flex flex-wrap items-end justify-between gap-4 pt-1">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-24 rounded-pill" />
          <Skeleton className="h-10 w-56 rounded-pill" />
          <Skeleton className="h-4 w-80 rounded-pill" />
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-11 w-32 rounded-pill" />
          <Skeleton className="h-11 w-36 rounded-pill" />
        </div>
      </div>
      <div className="flex flex-col gap-2 rounded-card bg-surface-1 p-5 shadow-card md:p-6">
        <Skeleton className="mb-3 h-5 w-24 rounded-pill" />
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-[76px] w-full rounded-[16px]" />
        ))}
      </div>
    </div>
  )
}
