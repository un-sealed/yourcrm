import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for the knowledge base list: header, toolbar, table + categories card. */
export default function KnowledgeBaseLoading() {
  return (
    <div className="mx-auto max-w-[1440px]" aria-busy="true" aria-label="Loading knowledge base">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-5 pt-1">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-10 w-48" />
          <Skeleton className="h-4 w-80 max-w-full" />
        </div>
        <Skeleton className="h-11 w-36 rounded-pill" />
      </div>
      <Skeleton className="mb-4 h-16 w-full rounded-card" />
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
        <Skeleton className="h-[420px] w-full rounded-card" />
        <Skeleton className="h-[220px] w-full rounded-card" />
      </div>
    </div>
  )
}
