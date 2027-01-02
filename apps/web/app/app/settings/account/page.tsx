"use client"

import { ErrorState, Skeleton } from "@unsealed-crm/ui"
import { Card, FormCard, PageHeader } from "@/components/page"
import { useAccount } from "./account-data"
import { LeaveSection } from "./leave-section"
import { EmailSection, NameSection, PasswordSection } from "./profile-sections"
import { DevicesSection } from "./devices-section"
import { TwoStepSection } from "./two-step-section"

/**
 * Your account (spec 04): name, address, password, two-step sign-in and where you are signed in.
 *
 * It belongs to the person and not to the workspace, so every role can open it.
 */
export default function AccountPage() {
  const account = useAccount()
  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader
        eyebrow="Personal"
        title="Your account"
        description="Your name, how you sign in, and where you are signed in."
      />
      {account.data ? (
        <FormCard>
          <NameSection account={account.data} />
          <EmailSection account={account.data} />
          <PasswordSection account={account.data} />
          <TwoStepSection account={account.data} />
          <DevicesSection />
          <LeaveSection />
        </FormCard>
      ) : account.isError ? (
        <Card>
          <ErrorState
            message="We couldn't load your account."
            onRetry={() => void account.refetch()}
          />
        </Card>
      ) : (
        <Skeleton
          className="h-[640px] w-full rounded-card"
          aria-busy="true"
          aria-label="Loading your account"
        />
      )}
    </div>
  )
}
