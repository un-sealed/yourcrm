import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for the public booking page: brand row, details hero, slot card. */
export default function PublicBookingLoading() {
  return (
    <div
      className="mx-auto flex min-h-dvh w-full max-w-[1100px] flex-col gap-4 px-3 py-6 md:px-4 md:py-10"
      aria-busy="true"
    >
      <Skeleton className="h-8 w-40 rounded-pill" />
      <div className="grid gap-4 lg:grid-cols-[380px_minmax(0,1fr)]">
        <Skeleton className="h-[320px] rounded-card" />
        <Skeleton className="h-[420px] rounded-card" />
      </div>
    </div>
  )
}
