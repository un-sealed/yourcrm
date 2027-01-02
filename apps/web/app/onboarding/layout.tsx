import { SignedInOnly } from "@/components/signed-in-only"

/** First-run onboarding works on the member's own workspace, so it needs a session. */
export default function OnboardingLayout({ children }: { children: React.ReactNode }) {
  return <SignedInOnly>{children}</SignedInOnly>
}
