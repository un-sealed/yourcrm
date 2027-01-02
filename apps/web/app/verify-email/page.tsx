import type { Metadata } from "next"
import { VerifyEmail } from "./verify-email"

export const metadata: Metadata = { title: "Confirm your email · Unsealed CRM" }

export default function VerifyEmailPage() {
  return <VerifyEmail />
}
