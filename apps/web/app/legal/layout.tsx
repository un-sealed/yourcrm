import { PublicShell } from "@/components/public-shell"
import { legalIsReachable } from "@/components/legal"
import { unknownAddress } from "@/lib/server/unknown-address"

/**
 * The legal pages. DRAFTS: a lawyer has to review them before
 * `COMPANY.published` in `lib/company.ts` is switched on.
 */
export default async function LegalLayout({ children }: { children: React.ReactNode }) {
  if (!legalIsReachable()) return unknownAddress()
  return <PublicShell>{children}</PublicShell>
}
