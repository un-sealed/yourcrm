import type { Metadata } from "next"
import { NOT_INDEXED } from "@/lib/public-metadata"
import { Invitation } from "./invitation"

export const metadata: Metadata = { title: "Your invitation", robots: NOT_INDEXED }

export default function InvitePage() {
  return <Invitation />
}
