import type { MetadataRoute } from "next"
import { getWebSettings } from "@/lib/server/settings"

// The public address is known to the running server and not to the build.
export const dynamic = "force-dynamic"

/**
 * Booking pages, the customer portal and the unsubscribe page are missing
 * here on purpose. They tell search engines themselves that they are not to
 * be listed, and an engine that may not open a page cannot read that.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/api/", "/mcp", "/app", "/admin", "/onboarding"],
    },
    sitemap: `${getWebSettings().APP_URL}/sitemap.xml`,
  }
}
