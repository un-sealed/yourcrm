import { Skeleton } from "@unsealed-crm/ui"

/** Loading skeleton for the first-run onboarding page: hero, checklist card, action. */
export default function OnboardingLoading() {
  return (
    <div
      className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col justify-center gap-4 px-3 py-8 md:px-4"
      aria-busy="true"
      aria-label="Loading onboarding"
    >
      <Skeleton className="h-[220px] w-full rounded-card" />
      <div className="flex flex-col gap-2 rounded-card bg-surface-1 p-5 shadow-card md:p-6">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-16 w-full rounded-[16px]" />
        ))}
      </div>
      <Skeleton className="h-11 w-full rounded-pill" />
    </div>
  )
}
