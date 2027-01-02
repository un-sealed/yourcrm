import { redirect } from "next/navigation"

/** The console has one page so far; land on it. */
export default function SystemAdminHome() {
  redirect("/admin/ai")
}
