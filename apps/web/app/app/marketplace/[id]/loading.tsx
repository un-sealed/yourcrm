import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for the app detail page: back link, hero card, then the detail grid. */
export default function MarketplaceAppLoading() {
  return (
    <div
      className="mx-auto flex max-w-[1440px] flex-col gap-4"
      aria-busy="true"
      aria-label="Loading app"
    >
      <Skeleton className="h-8 w-36 rounded-pill" />
      <Skeleton className="h-[188px] w-full rounded-card" />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Skeleton className="h-[320px] rounded-card" />
        <Skeleton className="h-[240px] rounded-card" />
      </div>
    </div>
  )
}
