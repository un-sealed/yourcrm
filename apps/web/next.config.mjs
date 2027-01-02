import { join } from "node:path"

const publicApiUrl = process.env.NEXT_PUBLIC_API_URL
if (publicApiUrl && !/^https?:\/\//.test(publicApiUrl)) {
  throw new Error("NEXT_PUBLIC_API_URL must be a full http(s) address, or left unset.")
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // The container image needs the self-contained server this writes to `.next/standalone` (see the
  // root Dockerfile). Everywhere else `next start` runs the build, and it warns about that output.
  output: process.env.NEXT_STANDALONE === "1" ? "standalone" : undefined,
  // The repository root, because the workspace packages and their dependencies live outside apps/web.
  outputFileTracingRoot: join(import.meta.dirname, "../.."),
  // `next dev` would otherwise write its own instructions into the repository's AGENTS.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
  // Workspace packages ship TypeScript source; compile them in the web bundle.
  transpilePackages: [
    "@unsealed-crm/ui",
    "@unsealed-crm/validation",
    "@unsealed-crm/config",
    "@unsealed-crm/auth",
    "@unsealed-crm/permissions",
    "@unsealed-crm/observability",
    "@unsealed-crm/events",
  ],
  // No `rewrites()` for the API: Next fixes their target while building. `/api/*` is passed on at
  // run time by `app/api/[...path]/route.ts`.
  async redirects() {
    // Analytics shipped as Dashboards; old links keep working.
    return [{ source: "/app/analytics", destination: "/app/dashboards", permanent: false }]
  },
  async headers() {
    return [
      {
        // The API sets its own. Headers that depend on the request are added in `proxy.ts`.
        source: "/((?!api/).*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
          },
        ],
      },
      {
        // A static file, so `proxy.ts` does not see it. It has no scripts to allow.
        source: "/offline.html",
        headers: [
          {
            key: "Content-Security-Policy",
            value:
              "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
          },
        ],
      },
    ]
  },
}

export default nextConfig
