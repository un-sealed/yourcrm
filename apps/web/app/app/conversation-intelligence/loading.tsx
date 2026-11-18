import { Skeleton } from "@unsealed-crm/ui"
import { AnalysisRowsSkeleton, DetailSkeleton } from "./_components/skeletons"

/** Loading skeleton: preserves the list + detail layout so nothing jumps. */
export default function ConversationIntelligenceLoading() {
  return (
    <div
      className="mx-auto max-w-[1440px]"
      aria-busy="true"
      aria-label="Loading conversation intelligence"
    >
      <div className="flex flex-wrap items-end justify-between gap-4 pb-5 pt-1">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-3.5 w-24" />
          <Skeleton className="h-10 w-80 max-w-full" />
          <Skeleton className="h-4 w-[28rem] max-w-full" />
        </div>
        <Skeleton className="h-11 w-56 rounded-pill" />
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-[360px_minmax(0,1fr)]">
        <div className="rounded-card bg-surface-1 p-4 shadow-card">
          <Skeleton className="mb-3 h-5 w-24" />
          <div className="mb-3 grid grid-cols-2 gap-2">
            <Skeleton className="h-10 rounded-pill" />
            <Skeleton className="h-10 rounded-pill" />
          </div>
          <AnalysisRowsSkeleton />
        </div>
        <div className="flex flex-col gap-4">
          <DetailSkeleton />
        </div>
      </div>
    </div>
  )
}
