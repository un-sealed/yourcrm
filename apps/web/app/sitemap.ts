import type { MetadataRoute } from "next"
import { LEGAL_PAGES, legalIsPublic } from "@/lib/company"
import { getWebSettings } from "@/lib/server/settings"

// The public address is known to the running server and not to the build.
export const dynamic = "force-dynamic"

export default function sitemap(): MetadataRoute.Sitemap {
  const origin = getWebSettings().APP_URL
  const paths = ["/", "/signup", ...(legalIsPublic() ? LEGAL_PAGES.map((page) => page.href) : [])]
  return paths.map((path) => ({ url: new URL(path, origin).toString() }))
}
