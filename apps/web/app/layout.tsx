import type { Metadata, Viewport } from "next"
import { Manrope } from "next/font/google"
import { headers } from "next/headers"
import "./globals.css"
import { Providers } from "./providers"
import { Toaster } from "@/components/toaster"
import { ServiceWorkerRegister } from "@/components/service-worker-register"
import { PRODUCT } from "@/lib/public-metadata"
import { NONCE_HEADER } from "@/lib/server/request-headers"
import { getWebSettings } from "@/lib/server/settings"

// Bundled at build time by next/font — no runtime request to Google.
const sans = Manrope({ subsets: ["latin"], variable: "--font-sans", display: "swap" })

/** A function, because the public address is known to the running server and not to the build. */
export function generateMetadata(): Metadata {
  return {
    metadataBase: new URL(getWebSettings().APP_URL),
    title: { default: PRODUCT, template: `%s · ${PRODUCT}` },
    description: "The AI-native CRM, fully hosted by Unsealed",
    manifest: "/manifest.webmanifest",
    icons: {
      icon: [
        { url: "/icons/icon.svg", type: "image/svg+xml" },
        { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
        { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      ],
      apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
    },
  }
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#111113",
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Reading a request header also makes every page render per request. It has to: a page built
  // in advance cannot carry a nonce, and the browser would refuse to run its scripts.
  const nonce = (await headers()).get(NONCE_HEADER) ?? undefined
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={sans.variable}
      // Crash reports name the version that crashed, which after a deploy is the one of this tab.
      data-release={getWebSettings().RELEASE_VERSION?.slice(0, 100)}
    >
      <body>
        <Providers nonce={nonce}>{children}</Providers>
        <Toaster />
        <ServiceWorkerRegister />
      </body>
    </html>
  )
}
