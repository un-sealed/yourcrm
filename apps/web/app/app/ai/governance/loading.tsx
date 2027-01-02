import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for the approval queue: header, filter pill and action cards. */
export default function AiGovernanceLoading() {
  return (
    <div className="mx-auto max-w-[1440px]" aria-busy="true" aria-label="Loading AI approvals">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-5 pt-1">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-10 w-52" />
          <Skeleton className="h-4 w-96 max-w-full" />
        </div>
        <Skeleton className="h-11 w-60 rounded-pill" />
      </div>
      <div className="flex flex-col gap-4">
        {[0, 1].map((i) => (
          <div
            key={i}
            className="flex flex-col gap-5 rounded-card bg-surface-1 p-5 shadow-card md:p-6"
          >
            <div className="flex items-start gap-4">
              <Skeleton className="h-11 w-11 shrink-0 rounded-full" />
              <div className="flex flex-1 flex-col gap-2">
                <Skeleton className="h-3 w-28" />
                <Skeleton className="h-5 w-2/3" />
                <Skeleton className="h-3 w-1/3" />
              </div>
            </div>
            <Skeleton className="h-28 w-full rounded-[16px]" />
            <div className="flex gap-2">
              <Skeleton className="h-11 w-44 rounded-pill" />
              <Skeleton className="h-11 w-24 rounded-pill" />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
