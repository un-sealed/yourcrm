import type { MetadataRoute } from "next"
import { LEGAL_PAGES, legalIsPublic } from "@/lib/company"
import { getAuthOptions } from "@/lib/server/auth-options"
import { getWebSettings } from "@/lib/server/settings"

// The public address is known to the running server and not to the build.
export const dynamic = "force-dynamic"

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = getWebSettings().APP_URL
  const { signupMode } = await getAuthOptions()
  const paths = [
    "/",
    ...(signupMode === "open" ? ["/signup"] : []),
    ...(legalIsPublic() ? LEGAL_PAGES.map((page) => page.href) : []),
  ]
  return paths.map((path) => ({ url: new URL(path, origin).toString() }))
}
