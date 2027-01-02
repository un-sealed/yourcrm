import type { Metadata } from "next"
import { NOT_INDEXED } from "@/lib/public-metadata"
import { PortalShell } from "./portal-shell"

/**
 * Customer portal layout (spec 45-customer-portal, P0).
 *
 * The portal is PUBLIC in the routing sense: unlike `/app/*`, this layout
 * is NOT wrapped in `SignedInOnly`, because its visitors are customers and
 * have no member session. Access control lives entirely in the API:
 * every `/api/v1/portal/*` call resolves the portal cookie server-side and
 * answers 401 or 404. Nothing on these pages is a security boundary.
 */
export const metadata: Metadata = {
  // Its visitors are customers of our customers, so our name does not belong in the title.
  title: { absolute: "Customer portal" },
  description: "Your tickets, quotes and invoices",
  robots: NOT_INDEXED,
}

export default function PortalLayout({ children }: { children: React.ReactNode }) {
  return <PortalShell>{children}</PortalShell>
}
