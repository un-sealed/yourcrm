import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for the invoice detail page: hero, document card, side cards. */
export default function InvoiceDetailLoading() {
  return (
    <div
      className="mx-auto flex max-w-[1440px] flex-col gap-4"
      aria-busy="true"
      aria-label="Loading invoice"
    >
      <Skeleton className="h-8 w-28 rounded-pill" />
      <Skeleton className="h-[200px] w-full rounded-card" />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Skeleton className="h-[560px] rounded-card" />
        <div className="flex flex-col gap-4">
          <Skeleton className="h-[320px] rounded-card" />
          <Skeleton className="h-[300px] rounded-card" />
        </div>
      </div>
    </div>
  )
}
