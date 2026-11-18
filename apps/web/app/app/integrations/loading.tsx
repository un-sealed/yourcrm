import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for the integrations gallery: header, then app tiles. */
export default function IntegrationsLoading() {
  return (
    <div
      className="mx-auto flex max-w-[1440px] flex-col gap-4"
      aria-busy="true"
      aria-label="Loading integrations"
    >
      <div className="flex flex-wrap items-end justify-between gap-4 pb-5 pt-1">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-10 w-56" />
          <Skeleton className="h-4 w-full max-w-xl" />
        </div>
        <Skeleton className="h-11 w-28 rounded-pill" />
      </div>
      <Skeleton className="h-4 w-24" />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {[0, 1, 2, 3, 4, 5].map((key) => (
          <div key={key} className="flex flex-col gap-4 rounded-card bg-surface-1 p-5 shadow-card">
            <div className="flex items-start gap-3.5">
              <Skeleton className="h-12 w-12 rounded-[16px]" />
              <div className="flex flex-1 flex-col gap-2">
                <Skeleton className="h-4 w-1/2" />
                <Skeleton className="h-3 w-full" />
              </div>
            </div>
            <div className="flex gap-1.5">
              <Skeleton className="h-6 w-16 rounded-pill" />
              <Skeleton className="h-6 w-20 rounded-pill" />
            </div>
            <div className="flex justify-between border-t border-border pt-4">
              <Skeleton className="h-4 w-20" />
              <Skeleton className="h-8 w-20 rounded-pill" />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
