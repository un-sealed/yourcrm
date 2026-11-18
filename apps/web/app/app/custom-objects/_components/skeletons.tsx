import { Skeleton } from "@unsealed-crm/ui"

/** Page header placeholder: eyebrow, light title, description, action pill. */
export function HeaderSkeleton({ action = true }: { action?: boolean }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 pb-5 pt-1">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-3.5 w-20" />
        <Skeleton className="h-10 w-56" />
        <Skeleton className="h-4 w-80 max-w-full" />
      </div>
      {action ? <Skeleton className="h-11 w-36 rounded-pill" /> : null}
    </div>
  )
}

/** List page placeholder: toolbar card above an inset table of monogram rows. */
export function ListSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <>
      <div className="mb-4 rounded-card bg-surface-1 p-2.5 shadow-card">
        <Skeleton className="h-11 w-full max-w-md rounded-pill" />
      </div>
      <div className="rounded-card bg-surface-1 p-2 shadow-card">
        <Skeleton className="h-11 w-full rounded-[16px]" />
        <div className="flex flex-col">
          {Array.from({ length: rows }, (_, i) => (
            <div
              key={i}
              className="flex items-center gap-3 border-b border-border px-4 py-3.5 last:border-0"
            >
              <Skeleton className="h-8 w-8 rounded-full" />
              <Skeleton className="h-3.5 w-40" />
              <Skeleton className="ml-auto h-3.5 w-24" />
              <Skeleton className="hidden h-3.5 w-48 md:block" />
            </div>
          ))}
        </div>
      </div>
    </>
  )
}

/** Object page placeholder: back link, header, tabs pill, records table. */
export function ObjectSkeleton() {
  return (
    <>
      <Skeleton className="mb-3 h-8 w-28 rounded-pill" />
      <HeaderSkeleton />
      <Skeleton className="mb-4 h-11 w-56 rounded-pill" />
      <ListSkeleton />
    </>
  )
}

/** Record page placeholder: back link, hero card, main + side columns. */
export function RecordSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <Skeleton className="h-8 w-28 rounded-pill" />
      <Skeleton className="h-[200px] w-full rounded-card" />
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <Skeleton className="h-[360px] rounded-card" />
        <Skeleton className="h-[240px] rounded-card" />
      </div>
    </div>
  )
}
