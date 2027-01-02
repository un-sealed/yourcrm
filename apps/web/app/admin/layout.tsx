import type { Metadata } from "next"
import { SignedInOnly } from "@/components/signed-in-only"
import { NOT_INDEXED } from "@/lib/public-metadata"
import { AdminShell } from "./admin-shell"

export const metadata: Metadata = { title: "Administration", robots: NOT_INDEXED }

export default function SystemAdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <SignedInOnly>
      <AdminShell>{children}</AdminShell>
    </SignedInOnly>
  )
}
