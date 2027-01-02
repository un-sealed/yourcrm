import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for a report page: back link, hero, results + facts. */
export default function ReportLoading() {
  return (
    <div
      className="mx-auto flex max-w-[1440px] flex-col gap-4"
      aria-busy="true"
      aria-label="Loading report"
    >
      <Skeleton className="h-8 w-28 rounded-pill" />
      <Skeleton className="h-[200px] w-full rounded-card" />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Skeleton className="h-[420px] rounded-card" />
        <Skeleton className="h-[320px] rounded-card" />
      </div>
    </div>
  )
}
