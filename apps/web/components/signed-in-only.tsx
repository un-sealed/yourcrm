import { redirect } from "next/navigation"
import { loginPath, WORKSPACES_PATH } from "@/lib/next-path"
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
export async function SignedInOnly({
  needsWorkspace = true,
  children,
}: {
  /** False for pages about the person, who may be in no workspace at all. */
  needsWorkspace?: boolean
  children: React.ReactNode
}) {
  const status = await getSessionStatus()
  if (status === "signed_out") redirect(loginPath(await requestedPath()))
  if (status === "no_workspace" && needsWorkspace) redirect(WORKSPACES_PATH)
  if (status === "unavailable") return <ServiceUnavailable />
  return children
}
