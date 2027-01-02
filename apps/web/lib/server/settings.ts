import { z } from "zod"

/**
 * Settings of the web SERVER, read from the environment when it runs.
 *
 * None of these may become `NEXT_PUBLIC_*` or move into `next.config.mjs`: both are fixed while
 * building (Next stores the result of `rewrites()` in the build output), and one build has to
 * work in every environment.
 */

const httpOrigin = z
  .url({
    protocol: /^https?$/,
    error: "must be a full http(s) address, e.g. https://api.example.com",
  })
  .transform((value) => new URL(value).origin)

const schema = z.object({
  /** Address this server uses to reach the API. Never sent to a browser. */
  API_URL: httpOrigin.default("http://localhost:4000"),
  /** Public address of the web app. */
  APP_URL: httpOrigin.default("http://localhost:3000"),
  /** Browsers upload files straight to storage, so its address has to be allowed in the CSP. */
  STORAGE_ENDPOINT: httpOrigin.default("http://localhost:9000"),
  STORAGE_PUBLIC_ENDPOINT: httpOrigin.optional(),
  STORAGE_BUCKET: z.string().default("unsealed-crm"),
  STORAGE_FORCE_PATH_STYLE: z
    .string()
    .default("true")
    .transform((value) => value === "true"),
  /** Version or commit of this build. Crash reports from browsers carry it. */
  RELEASE_VERSION: z.string().max(200).optional(),
  /** How many reverse proxies stand in front of THIS server (see `client-address.ts`). */
  TRUSTED_PROXY_HOPS: z
    .string()
    .regex(/^\d{1,2}$/, "must be a whole number, 0 or more")
    .default("0")
    .transform(Number),
})

export type WebSettings = z.infer<typeof schema>

export function parseWebSettings(source: Record<string, string | undefined>): WebSettings {
  // Compose files pass unset variables as "", which must mean "use the default".
  const given = Object.fromEntries(
    Object.keys(schema.shape)
      .map((key) => [key, source[key]?.trim()] as const)
      .filter(([, value]) => value !== undefined && value !== ""),
  )
  const parsed = schema.safeParse(given)
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => `${issue.path.join(".")} ${issue.message}`)
    throw new Error(`Invalid web server settings: ${problems.join("; ")}`)
  }
  return parsed.data
}

let settings: WebSettings | undefined

export function getWebSettings(): WebSettings {
  return (settings ??= parseWebSettings(process.env))
}

/**
 * Where presigned upload links point. With virtual-hosted buckets (AWS S3 and friends) that is
 * the bucket's own host name, not the endpoint: allowing the bare endpoint would block uploads,
 * and allowing every bucket under it would let an injected script send data to its own.
 */
export function storageOrigin(from: WebSettings): string {
  const endpoint = new URL(from.STORAGE_PUBLIC_ENDPOINT ?? from.STORAGE_ENDPOINT)
  if (!from.STORAGE_FORCE_PATH_STYLE) {
    endpoint.hostname = `${from.STORAGE_BUCKET}.${endpoint.hostname}`
  }
  return endpoint.origin
}
