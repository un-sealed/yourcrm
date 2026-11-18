import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for the agents page: header, agent list card and detail cards. */
export default function AiAgentsLoading() {
  return (
    <div className="mx-auto max-w-[1440px]" aria-busy="true" aria-label="Loading AI agents">
      <div className="flex flex-col gap-2 pb-5 pt-1">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-10 w-48" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <div className="flex flex-col gap-2 rounded-card bg-surface-1 p-3 shadow-card">
          <Skeleton className="mx-3 my-2 h-3 w-16" />
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-3 p-3">
              <Skeleton className="h-10 w-10 shrink-0 rounded-full" />
              <div className="flex flex-1 flex-col gap-2">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-3 w-full" />
              </div>
            </div>
          ))}
        </div>
        <div className="flex flex-col gap-4">
          <Skeleton className="h-[340px] w-full rounded-card" />
          <Skeleton className="h-[200px] w-full rounded-card" />
        </div>
      </div>
    </div>
  )
}
