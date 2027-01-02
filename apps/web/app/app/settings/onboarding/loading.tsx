import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for the in-app onboarding checklist: header, then the checklist card. */
export default function SettingsOnboardingLoading() {
  return (
    <div
      className="mx-auto flex w-full max-w-[1440px] flex-col gap-4"
      aria-busy="true"
      aria-label="Loading onboarding checklist"
    >
      <div className="flex flex-col gap-2 pb-5 pt-1">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-10 w-64" />
        <Skeleton className="h-4 w-full max-w-xl" />
      </div>
      <div className="flex flex-col gap-3 rounded-card bg-surface-1 p-5 shadow-card md:p-6">
        <Skeleton className="mb-2 h-5 w-40" />
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-16 w-full rounded-[16px]" />
        ))}
      </div>
    </div>
  )
}
