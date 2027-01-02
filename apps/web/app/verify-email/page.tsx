import type { Metadata } from "next"
import { NOT_INDEXED } from "@/lib/public-metadata"
import { VerifyEmail } from "./verify-email"

export const metadata: Metadata = { title: "Confirm your email", robots: NOT_INDEXED }

export default function VerifyEmailPage() {
  return <VerifyEmail />
}
