/**
 * Where the browser sends API calls: "" for the page's own origin, the normal case.
 *
 * The server side of that origin passes `/api/*` on to the API (the reverse proxy in production,
 * `app/api/[...path]/route.ts` otherwise). One build therefore works on any domain, the session
 * cookie stays first-party and no CORS is involved.
 *
 * NEXT_PUBLIC_API_URL is only for installations that publish the API on an origin of its own.
 * Next copies it into the bundle while building, so it cannot differ per environment.
 */
export function publicApiUrl(): string {
  return (process.env.NEXT_PUBLIC_API_URL ?? "").trim().replace(/\/+$/, "")
}
