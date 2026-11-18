import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for API & webhooks: header, pill tabs, then the list card. */
export default function ApiWebhooksLoading() {
  return (
    <div
      className="mx-auto flex max-w-[1440px] flex-col gap-4"
      aria-busy="true"
      aria-label="Loading API and webhooks"
    >
      <div className="flex flex-wrap items-end justify-between gap-4 pb-5 pt-1">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-10 w-64" />
          <Skeleton className="h-4 w-full max-w-xl" />
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-11 w-28 rounded-pill" />
          <Skeleton className="h-11 w-40 rounded-pill" />
        </div>
      </div>
      <Skeleton className="h-12 w-full max-w-md rounded-pill" />
      <div className="flex flex-col gap-2 rounded-card bg-surface-1 p-5 shadow-card md:p-6">
        <Skeleton className="mb-3 h-5 w-48" />
        {[0, 1, 2].map((key) => (
          <Skeleton key={key} className="h-[104px] w-full rounded-[16px]" />
        ))}
      </div>
    </div>
  )
}
