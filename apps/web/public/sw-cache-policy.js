// Pure caching predicates, split out of sw.js so they have a single
// source of truth that both the running service worker (via
// `importScripts`, below) and its test load and exercise directly —
// `apps/web/lib/sw-cache-policy.test.ts` reads and evaluates this exact
// file, so the test can never silently drift from what actually ships.
// No DOM/SW globals used here: keep these functions pure (request or
// response in, boolean out) so they stay testable outside a service-worker
// context.

/**
 * True for any request under an API mount, same-origin or cross-origin.
 * `lib/api-client.ts` calls the API on the page's own origin, or on
 * NEXT_PUBLIC_API_URL where an installation publishes it elsewhere (see
 * lib/env.ts). A `fetch` event fires for both, so this matches on
 * `pathname` alone rather than origin.
 */
function isApiRequest(url) {
  return url.pathname.includes("/api/")
}

/** Next.js build output: content-hashed and safe to cache-first. */
function isBuildAsset(url) {
  return url.pathname.startsWith("/_next/static/")
}

/** Our own files from `public/`: no user data, and safe to show one version late. */
function isStaticFile(url) {
  return /^\/(icons|brand)\//.test(url.pathname) || url.pathname === "/manifest.webmanifest"
}

/** What Next's router fetches instead of a whole document when someone follows a link. */
function isPagePayload(url, headers) {
  return headers.has("rsc") || url.searchParams.has("_rsc")
}

/**
 * Only a page that really loaded may be replayed later. A redirect depends on who was signed in
 * at that moment, and an error says nothing about the page.
 */
function isStorablePage(response) {
  return response.ok && !response.redirected && response.type === "basic"
}

// Explicit exposure (rather than relying on implicit top-level-function
// hoisting onto the worker global) so it's obvious at a glance that
// `sw.js`'s `importScripts("/sw-cache-policy.js")` picks these up.
self.isApiRequest = isApiRequest
self.isBuildAsset = isBuildAsset
self.isStaticFile = isStaticFile
self.isPagePayload = isPagePayload
self.isStorablePage = isStorablePage
