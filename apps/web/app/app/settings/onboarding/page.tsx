"use client"

import { OnboardingChecklist } from "@/components/onboarding-checklist"
import { Card, CardHeader, PageHeader } from "@/components/page"

/** Onboarding checklist surfaced inside the app (spec 42-onboarding). */
export default function SettingsOnboardingPage() {
  return (
    <div className="mx-auto w-full max-w-[1440px]">
      <PageHeader
        eyebrow="Settings"
        title="Onboarding checklist"
        description="Tracks real progress toward first value. Steps complete themselves as your workspace gets real data — nothing here can be checked off by hand."
      />
      <Card>
        <CardHeader title="Workspace setup" subtitle="Your path to the first closed deal." />
        <OnboardingChecklist />
      </Card>
    </div>
  )
}
