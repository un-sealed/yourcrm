import { SignedInOnly } from "@/components/signed-in-only"
import { AdminShell } from "./admin-shell"

export default function SystemAdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <SignedInOnly>
      <AdminShell>{children}</AdminShell>
    </SignedInOnly>
  )
}
