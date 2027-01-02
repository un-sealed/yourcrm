import type { Metadata } from "next"
import { AppShell } from "@/components/app-shell"
import { SignedInOnly } from "@/components/signed-in-only"
import { NOT_INDEXED } from "@/lib/public-metadata"

export const metadata: Metadata = { robots: NOT_INDEXED }

/** The app for signed-in members: nav shell around every /app page. */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <SignedInOnly>
      <AppShell>{children}</AppShell>
    </SignedInOnly>
  )
}
