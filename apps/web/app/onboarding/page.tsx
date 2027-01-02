"use client"

import { OnboardingChecklist } from "@/components/onboarding-checklist"
import { BrandMark } from "@/components/brand-mark"
import { ActionLink, Card, PAGE_ICONS } from "@/components/page"

/**
 * First-run onboarding (spec 42-onboarding). Replaces the earlier
 * placeholder: every step below is computed server-side from real
 * workspace data (people/deals/pipelines/memberships/workspace settings),
 * never from a click here — see `OnboardingChecklist`.
 */
export default function OnboardingPage() {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-2xl flex-col justify-center gap-4 px-3 py-8 md:px-4">
      <section className="relative overflow-hidden rounded-card bg-night p-6 text-night-ink ring-1 ring-inset ring-night-border md:p-8">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-40 -left-16 h-72 w-[28rem] rounded-full bg-volt opacity-25 blur-3xl"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full border border-white/[0.06]"
        />
        <BrandMark className="relative h-11 w-11" />
        <h1 className="relative mt-6 text-[34px] font-light leading-[1.1] tracking-[-0.035em] md:text-[44px]">
          Welcome to Unsealed CRM
        </h1>
        <p className="relative mt-3 max-w-lg text-[15px] leading-relaxed text-night-ink-muted">
          A few real actions get your workspace to first value. Each step below completes itself as
          soon as you&apos;ve actually done it — nothing to check off by hand.
        </p>
      </section>

      <Card>
        <OnboardingChecklist />
      </Card>

      <ActionLink
        href="/app/dashboard"
        variant="outline"
        icon={PAGE_ICONS.arrowRight}
        className="w-full justify-center"
      >
        Go to dashboard
      </ActionLink>
    </div>
  )
}
