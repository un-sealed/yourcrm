import type { Metadata } from "next"
import { SignedInOnly } from "@/components/signed-in-only"
import { NOT_INDEXED } from "@/lib/public-metadata"

export const metadata: Metadata = { title: "Set up your workspace", robots: NOT_INDEXED }

/** First-run onboarding works on the member's own workspace, so it needs a session. */
export default function OnboardingLayout({ children }: { children: React.ReactNode }) {
  return <SignedInOnly>{children}</SignedInOnly>
}
