import { redirect } from "next/navigation"
import { loginPath } from "@/lib/next-path"
import { getSessionStatus, requestedPath } from "@/lib/session"
import { ServiceUnavailable } from "./service-unavailable"

/**
 * Wraps the layouts of areas that need a member's session (`/app`, `/admin`, `/onboarding`).
 *
 * It decides what to show, not what may be read: pages hold no data of their own, and the API
 * checks the session on every call. A layout is not rendered again while people move between
 * its pages, so a session that ends in the meantime is noticed by `lib/session-expiry.ts`. That
 * also covers an "unknown" session, which this server cannot check.
 */
export async function SignedInOnly({ children }: { children: React.ReactNode }) {
  const status = await getSessionStatus()
  if (status === "signed_out") redirect(loginPath(await requestedPath()))
  if (status === "unavailable") return <ServiceUnavailable />
  return children
}
