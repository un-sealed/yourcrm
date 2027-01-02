import { storageOrigin, type WebSettings } from "./settings"

/**
 * Headers that depend on the request or on run-time settings. The ones that never change
 * (content sniffing, referrer, permissions) are in `next.config.mjs`.
 */

/**
 * Pages customers put into their own websites. The forms spec (23-forms) asks for embeddable
 * forms at `/forms/:publicId`; booking pages (48-booking-links) are only ever linked to. Framing
 * anything else would let another site trick people into clicking inside the CRM.
 */
const EMBEDDABLE = /^\/forms\/[^/]+\/?$/

export type PageRequest = {
  path: string
  nonce: string
  settings: WebSettings
  /** NEXT_PUBLIC_API_URL: "" unless the API has a public origin of its own. */
  publicApiUrl: string
  development: boolean
}

export function contentSecurityPolicy(page: PageRequest): string {
  const { settings } = page
  const storage = storageOrigin(settings)
  const api = page.publicApiUrl === "" ? [] : [new URL(page.publicApiUrl).origin]

  const directives: [name: string, ...sources: string[]][] = [
    ["default-src", "'self'"],
    [
      "script-src",
      "'self'",
      `'nonce-${page.nonce}'`,
      // Scripts we trust may load the page's other chunks; `'self'` is for older browsers.
      "'strict-dynamic'",
      // React rebuilds server stack traces with eval, in development only.
      ...(page.development ? ["'unsafe-eval'"] : []),
    ],
    // Charts and positioned menus set style attributes, which a nonce cannot cover.
    ["style-src", "'self'", "'unsafe-inline'"],
    // Logos and avatars may live anywhere. Storage is listed for installations without https.
    ["img-src", "'self'", "data:", "blob:", "https:", ...(isHttps(storage) ? [] : [storage])],
    ["font-src", "'self'"],
    [
      "connect-src",
      "'self'",
      // Safari does not count a websocket to the same host as `'self'`.
      websocketOrigin(settings.APP_URL),
      storage,
      ...api.flatMap((origin) => [origin, websocketOrigin(origin)]),
    ],
    // PDFs are shown where they are stored, in the browser's own viewer.
    ["frame-src", "'self'", storage],
    ["object-src", "'none'"],
    ["base-uri", "'self'"],
    ["form-action", "'self'"],
    ["frame-ancestors", EMBEDDABLE.test(page.path) ? "*" : "'none'"],
    ...(isHttps(settings.APP_URL) ? [["upgrade-insecure-requests"] as [string]] : []),
  ]
  return directives.map((directive) => directive.join(" ")).join("; ")
}

export function securityHeaders(page: PageRequest): Record<string, string> {
  return {
    "content-security-policy": contentSecurityPolicy(page),
    // For browsers that predate `frame-ancestors`.
    ...(EMBEDDABLE.test(page.path) ? {} : { "x-frame-options": "DENY" }),
    // On a plain-http address the header would be ignored at best, and lock people out of a
    // test machine at worst.
    ...(isHttps(page.settings.APP_URL) ? { "strict-transport-security": "max-age=31536000" } : {}),
  }
}

/** A fresh, unguessable value per page view: 128 random bits. */
export function createNonce(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(16))))
}

function isHttps(url: string): boolean {
  return url.startsWith("https:")
}

function websocketOrigin(origin: string): string {
  return origin.replace(/^http/, "ws")
}
