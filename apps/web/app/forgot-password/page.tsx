import type { Metadata } from "next"
import { getAuthOptions } from "@/lib/server/auth-options"
import { ForgotPasswordForm } from "./forgot-password-form"

export const metadata: Metadata = { title: "Reset your password · Unsealed CRM" }

export default async function ForgotPasswordPage() {
  const { mailDelivers } = await getAuthOptions()
  return <ForgotPasswordForm mailDelivers={mailDelivers} />
}
