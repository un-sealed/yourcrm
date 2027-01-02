import type { Metadata } from "next"
import { NOT_INDEXED } from "@/lib/public-metadata"
import { getAuthOptions } from "@/lib/server/auth-options"
import { ForgotPasswordForm } from "./forgot-password-form"

export const metadata: Metadata = { title: "Reset your password", robots: NOT_INDEXED }

export default async function ForgotPasswordPage() {
  const { mailDelivers } = await getAuthOptions()
  return <ForgotPasswordForm mailDelivers={mailDelivers} />
}
