import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for settings: header, pill tabs, then a form card. */
export default function SettingsLoading() {
  return (
    <div
      className="mx-auto flex max-w-[1440px] flex-col gap-4"
      aria-busy="true"
      aria-label="Loading settings"
    >
      <div className="flex flex-wrap items-end justify-between gap-4 pb-5 pt-1">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-10 w-48" />
          <Skeleton className="h-4 w-80" />
        </div>
        <Skeleton className="h-11 w-64 rounded-pill" />
      </div>
      <Skeleton className="h-12 w-full max-w-xl rounded-pill" />
      <div className="rounded-card bg-surface-1 p-5 shadow-card md:p-7">
        {[0, 1].map((i) => (
          <div
            key={i}
            className="grid gap-5 border-b border-border py-5 first:pt-0 last:border-0 md:grid-cols-[220px_minmax(0,1fr)] md:gap-8"
          >
            <div className="flex flex-col gap-2">
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-3 w-40" />
            </div>
            <div className="flex flex-col gap-4">
              <Skeleton className="h-10 w-full rounded-ctl" />
              <div className="grid gap-4 sm:grid-cols-2">
                <Skeleton className="h-10 rounded-ctl" />
                <Skeleton className="h-10 rounded-ctl" />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
