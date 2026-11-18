import { Skeleton } from "@unsealed-crm/ui"

/** Grouped-results placeholder: two result cards of monogram rows. */
export function ResultsSkeleton() {
  return (
    <>
      {[3, 2].map((rows, g) => (
        <div key={g} className="rounded-card bg-surface-1 p-5 shadow-card md:p-6">
          <Skeleton className="mb-4 h-5 w-32" />
          <div className="flex flex-col gap-3">
            {Array.from({ length: rows }, (_, i) => (
              <div key={i} className="flex items-center gap-3 px-3">
                <Skeleton className="h-10 w-10 rounded-full" />
                <div className="flex flex-1 flex-col gap-2">
                  <Skeleton className="h-3.5 w-1/3" />
                  <Skeleton className="h-3 w-1/2" />
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </>
  )
}
