/**
 * `?next=` on the sign-in pages: where to go once signed in.
 *
 * The value comes from the address bar, so anyone can write it into a link they send around.
 * Only a path on this site is accepted; otherwise a real sign-in page would hand people over to
 * somebody else's copy of it.
 */

/** Where people land when nothing else was asked for. */
export const HOME_PATH = "/app/dashboard"

/** For people who are signed in but in no workspace (any more), and to choose another one. */
export const WORKSPACES_PATH = "/workspaces"

export const ACCOUNT_PATH = "/app/settings/account"

/** Never a real host: it only lets `URL` resolve a path the way a browser does. */
const ANY_ORIGIN = "http://site.invalid"

/** Sending people back to these would go in circles, or show them raw data. */
const NOT_A_DESTINATION = /^\/(login|signup|api)(\/|$)/

export function safeNextPath(value: string | string[] | null | undefined): string | null {
  if (typeof value !== "string" || !value.startsWith("/")) return null
  // Browsers read "\" as "/" and ignore tabs and line breaks, so "/\evil.example" and
  // "/<tab>/evil.example" both lead to another site.
  if (/[\\\u0000-\u001f\u007f]/.test(value)) return null
  if (!URL.canParse(value, ANY_ORIGIN)) return null

  const url = new URL(value, ANY_ORIGIN)
  const path = url.pathname + url.search + url.hash
  // Checked after resolving: "/.//evil.example" only turns into "//evil.example" here.
  if (url.origin !== ANY_ORIGIN || path.startsWith("//")) return null
  return NOT_A_DESTINATION.test(url.pathname) ? null : path
}

export function loginPath(next?: string | null): string {
  const destination = safeNextPath(next)
  return destination === null ? "/login" : `/login?next=${encodeURIComponent(destination)}`
}

/** The same destination on the other sign-in page, for the "No account?" style links. */
export function withNext(page: "/login" | "/signup", next: string | null): string {
  return next === null ? page : `${page}?next=${encodeURIComponent(next)}`
}
