import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for the ticket detail page. */
export default function TicketDetailLoading() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading ticket">
      <Skeleton className="h-8 w-64" />
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-24 w-full" />
    </div>
  )
}
