import { redirect } from "next/navigation"
import { legalIsPublic } from "@/lib/company"
import { HOME_PATH, safeNextPath } from "@/lib/next-path"
import { publicMetadata } from "@/lib/public-metadata"
import { getAuthOptions } from "@/lib/server/auth-options"
import { getSessionStatus, isSignedIn } from "@/lib/session"
import { SignupClosed, SignupForm } from "./signup-form"

export const metadata = publicMetadata({
  title: "Create your workspace",
  description: "Sign up for Unsealed CRM and invite your team.",
  path: "/signup",
})

type Props = { searchParams: Promise<{ next?: string | string[] }> }

/** Create a workspace, then continue to `?next=`. Signed-in people go straight there. */
export default async function SignupPage({ searchParams }: Props) {
  const next = safeNextPath((await searchParams).next)
  if (isSignedIn(await getSessionStatus())) redirect(next ?? HOME_PATH)
  const { signupMode } = await getAuthOptions()
  if (signupMode !== "open") return <SignupClosed mode={signupMode} next={next} />
  return <SignupForm next={next} showLegal={legalIsPublic()} />
}
