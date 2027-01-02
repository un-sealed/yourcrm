import { COMPANY } from "@/lib/company"
import { securityText } from "@/lib/server/security-txt"
import { getWebSettings } from "@/lib/server/settings"

// The date in it moves with the day on which it is read.
export const dynamic = "force-dynamic"

export function GET(): Response {
  const text = securityText(COMPANY.securityEmail, getWebSettings().APP_URL, new Date())
  const headers = { "content-type": "text/plain; charset=utf-8" }
  if (text === null) return new Response("Not found\n", { status: 404, headers })
  return new Response(text, { headers: { ...headers, "cache-control": "public, max-age=86400" } })
}
