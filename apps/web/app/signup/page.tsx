import { redirect } from "next/navigation"
import { HOME_PATH, safeNextPath } from "@/lib/next-path"
import { getSessionStatus } from "@/lib/session"
import { SignupForm } from "./signup-form"

type Props = { searchParams: Promise<{ next?: string | string[] }> }

/** Create a workspace, then continue to `?next=`. Signed-in people go straight there. */
export default async function SignupPage({ searchParams }: Props) {
  const next = safeNextPath((await searchParams).next)
  if ((await getSessionStatus()) === "signed_in") redirect(next ?? HOME_PATH)
  return <SignupForm next={next} />
}
