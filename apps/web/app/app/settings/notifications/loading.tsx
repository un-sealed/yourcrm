import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for notification preferences: header, then the form card. */
export default function NotificationPreferencesLoading() {
  return (
    <div
      className="mx-auto flex w-full max-w-[1440px] flex-col gap-4"
      aria-busy="true"
      aria-label="Loading notification preferences"
    >
      <div className="flex flex-col gap-2 pb-5 pt-1">
        <Skeleton className="h-8 w-28 rounded-pill" />
        <Skeleton className="h-10 w-72" />
        <Skeleton className="h-4 w-full max-w-lg" />
      </div>
      <Skeleton className="h-[360px] w-full rounded-card" />
      <Skeleton className="h-[200px] w-full rounded-card" />
    </div>
  )
}
