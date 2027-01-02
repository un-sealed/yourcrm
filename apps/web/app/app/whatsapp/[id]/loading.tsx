import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for a WhatsApp conversation: chat card beside the facts card. */
export default function WhatsAppThreadLoading() {
  return (
    <div
      className="mx-auto flex max-w-[1440px] flex-col gap-4"
      aria-busy="true"
      aria-label="Loading conversation"
    >
      <Skeleton className="h-8 w-28 rounded-pill" />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Skeleton className="h-[600px] rounded-card" />
        <Skeleton className="h-[280px] rounded-card" />
      </div>
    </div>
  )
}
