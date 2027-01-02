import { Skeleton } from "@unsealed-crm/ui"

/** Placeholder rows for the analyses list: type disc, label, two text lines. */
export function AnalysisRowsSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-start gap-3 p-3">
          <Skeleton className="h-9 w-9 shrink-0 rounded-full" />
          <div className="flex flex-1 flex-col gap-2">
            <div className="flex justify-between gap-2">
              <Skeleton className="h-3.5 w-24" />
              <Skeleton className="h-5 w-16 rounded-pill" />
            </div>
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-1/2" />
          </div>
        </div>
      ))}
    </>
  )
}

/** Placeholder for the analysis card and the transcript card beneath it. */
export function DetailSkeleton() {
  return (
    <>
      <div className="rounded-card bg-surface-1 p-5 shadow-card md:p-6">
        <div className="mb-5 flex items-start gap-3">
          <Skeleton className="h-12 w-12 shrink-0 rounded-full" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-7 w-48" />
            <Skeleton className="h-3 w-2/3" />
          </div>
        </div>
        <Skeleton className="h-28 w-full rounded-[16px]" />
      </div>
      <div className="rounded-card bg-surface-1 p-5 shadow-card md:p-6">
        <Skeleton className="mb-5 h-5 w-56" />
        <div className="flex flex-col gap-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-start gap-3">
              <Skeleton className="h-8 w-8 shrink-0 rounded-full" />
              <Skeleton className="h-16 flex-1 rounded-[16px]" />
            </div>
          ))}
        </div>
      </div>
    </>
  )
}
