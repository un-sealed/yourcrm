import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for the assistant: header, history card and chat card. */
export default function AiLoading() {
  return (
    <div
      className="mx-auto flex h-full min-h-[600px] max-w-[1440px] flex-col"
      aria-busy="true"
      aria-label="Loading Wax"
    >
      <div className="flex flex-wrap items-end justify-between gap-4 pb-5 pt-1">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-10 w-56" />
          <Skeleton className="h-4 w-80 max-w-full" />
        </div>
        <Skeleton className="h-11 w-32 rounded-pill" />
      </div>
      <div className="flex min-h-0 flex-1 gap-4">
        <div className="hidden w-72 flex-col gap-2 rounded-card bg-surface-1 p-3 shadow-card md:flex">
          <Skeleton className="mx-3 my-2 h-3 w-24" />
          <Skeleton className="h-11 w-full rounded-pill" />
          <Skeleton className="h-11 w-full rounded-pill" />
          <Skeleton className="h-11 w-full rounded-pill" />
        </div>
        <div className="flex flex-1 flex-col rounded-card bg-surface-1 shadow-card">
          <div className="flex flex-1 flex-col gap-4 px-4 py-5 md:px-8 md:py-7">
            <Skeleton className="ml-auto h-12 w-1/2 rounded-[22px]" />
            <Skeleton className="h-32 w-full rounded-[22px]" />
          </div>
          <div className="border-t border-border p-3 md:px-6 md:py-4">
            <Skeleton className="mx-auto h-[60px] w-full max-w-4xl rounded-[28px]" />
          </div>
        </div>
      </div>
    </div>
  )
}
