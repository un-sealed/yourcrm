import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for the email thread detail page: hero, thread card, side facts. */
export default function EmailThreadLoading() {
  return (
    <div
      className="mx-auto flex max-w-[1440px] flex-col gap-4"
      aria-busy="true"
      aria-label="Loading email thread"
    >
      <Skeleton className="h-8 w-24 rounded-pill" />
      <Skeleton className="h-[200px] w-full rounded-card" />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Skeleton className="h-[460px] rounded-card" />
        <div className="flex flex-col gap-4">
          <Skeleton className="h-[220px] rounded-card" />
          <Skeleton className="h-[260px] rounded-card" />
        </div>
      </div>
    </div>
  )
}
