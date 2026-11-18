import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for the calendar month view: header, month card, side column. */
export default function CalendarLoading() {
  return (
    <div
      className="mx-auto flex max-w-[1440px] flex-col gap-4"
      aria-busy="true"
      aria-label="Loading calendar"
    >
      <div className="flex flex-wrap items-end justify-between gap-4 pb-1 pt-1">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-24 rounded-pill" />
          <Skeleton className="h-10 w-48 rounded-pill" />
          <Skeleton className="h-4 w-80 rounded-pill" />
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-11 w-28 rounded-pill" />
          <Skeleton className="h-11 w-32 rounded-pill" />
        </div>
      </div>
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Skeleton className="h-[680px] w-full rounded-card" />
        <div className="flex flex-col gap-4">
          <Skeleton className="h-[220px] w-full rounded-card" />
          <Skeleton className="h-[280px] w-full rounded-card" />
        </div>
      </div>
    </div>
  )
}
