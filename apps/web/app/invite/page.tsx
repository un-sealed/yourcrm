import type { Metadata } from "next"
import { Invitation } from "./invitation"

export const metadata: Metadata = { title: "Your invitation · Unsealed CRM" }

export default function InvitePage() {
  return <Invitation />
}
