import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for the WhatsApp conversation list: header, toolbar, rows. */
export default function WhatsAppLoading() {
  return (
    <div className="mx-auto max-w-[1440px]" aria-busy="true" aria-label="Loading WhatsApp">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-5 pt-1">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-10 w-44" />
          <Skeleton className="h-4 w-72" />
        </div>
        <Skeleton className="h-11 w-44 rounded-pill" />
      </div>
      <Skeleton className="mb-4 h-16 w-full rounded-card" />
      <div className="flex flex-col gap-1 rounded-card bg-surface-1 p-2 shadow-card">
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-[68px] w-full rounded-[18px]" />
        ))}
      </div>
    </div>
  )
}
