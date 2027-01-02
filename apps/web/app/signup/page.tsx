import { redirect } from "next/navigation"
import { HOME_PATH, safeNextPath } from "@/lib/next-path"
import { getAuthOptions } from "@/lib/server/auth-options"
import { getSessionStatus, isSignedIn } from "@/lib/session"
import { SignupClosed, SignupForm } from "./signup-form"

type Props = { searchParams: Promise<{ next?: string | string[] }> }

/** Create a workspace, then continue to `?next=`. Signed-in people go straight there. */
export default async function SignupPage({ searchParams }: Props) {
  const next = safeNextPath((await searchParams).next)
  if (isSignedIn(await getSessionStatus())) redirect(next ?? HOME_PATH)
  const { signupMode } = await getAuthOptions()
  if (signupMode !== "open") return <SignupClosed mode={signupMode} next={next} />
  return <SignupForm next={next} />
}
