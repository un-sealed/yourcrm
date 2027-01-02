import { redirect } from "next/navigation"
import { HOME_PATH, safeNextPath } from "@/lib/next-path"
import { publicMetadata } from "@/lib/public-metadata"
import { getSessionStatus } from "@/lib/session"
import { LoginForm } from "./login-form"

export const metadata = publicMetadata({
  title: "Log in",
  description: "Log in to your Unsealed CRM workspace.",
  path: "/login",
})

type Props = { searchParams: Promise<{ next?: string | string[] }> }

/** Sign in, then continue to `?next=`. People who already are signed in go straight there. */
export default async function LoginPage({ searchParams }: Props) {
  const next = safeNextPath((await searchParams).next)
  if ((await getSessionStatus()) === "signed_in") redirect(next ?? HOME_PATH)
  return <LoginForm next={next} />
}
