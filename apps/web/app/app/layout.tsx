import { AppShell } from "@/components/app-shell"
import { SignedInOnly } from "@/components/signed-in-only"

/** The app for signed-in members: nav shell around every /app page. */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <SignedInOnly>
      <AppShell>{children}</AppShell>
    </SignedInOnly>
  )
}
