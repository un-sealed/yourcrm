import type { Metadata } from "next"
import { NOT_INDEXED } from "@/lib/public-metadata"
import { ResetPasswordForm } from "./reset-password-form"

export const metadata: Metadata = { title: "Choose a new password", robots: NOT_INDEXED }

export default function ResetPasswordPage() {
  return <ResetPasswordForm />
}
