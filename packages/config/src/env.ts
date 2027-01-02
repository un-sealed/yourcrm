import { z } from "zod"
import { mailEnvProblems } from "./mail-env"

/**
 * Values published in this repository so a fresh checkout runs with no
 * `.env`. Anyone can read them, so production refuses to start on any of
 * them (see `productionProblems`).
 */
const DEV_ENCRYPTION_KEY = "y".repeat(64)
const DEV_DATABASE_PASSWORD = "unsealed_crm_dev"
const DEV_STORAGE_CREDENTIAL = "minioadmin"

/** True for an address that never leaves this machine. */
export function isLoopbackUrl(value: string): boolean {
  if (!URL.canParse(value)) return false
  const { hostname } = new URL(value)
  return (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname === "[::1]" ||
    /^127(\.\d{1,3}){3}$/.test(hostname)
  )
}

/** https anywhere, or http when the traffic stays on this machine. */
function isHttpsOrLoopback(value: string): boolean {
  return URL.canParse(value) && (new URL(value).protocol === "https:" || isLoopbackUrl(value))
}

/** A Sentry address: `https://<public key>@<host>/<numeric project id>`. */
function isSentryDsn(value: string): boolean {
  if (!isHttpsOrLoopback(value)) return false
  const { username, pathname } = new URL(value)
  return username !== "" && /\/\d+\/?$/.test(pathname)
}

/** Comma list of web origins, normalised to what browsers send as `Origin`. */
const originList = z
  .string()
  .optional()
  .transform((value, ctx) => {
    const origins = new Set<string>()
    for (const entry of (value ?? "").split(",").map((part) => part.trim())) {
      if (entry === "") continue
      const url = URL.canParse(entry) ? new URL(entry) : null
      const isOrigin =
        url !== null &&
        (url.protocol === "https:" || url.protocol === "http:") &&
        url.pathname === "/" &&
        url.search === "" &&
        url.hash === "" &&
        url.username === ""
      if (!isOrigin || entry.includes("*")) {
        ctx.addIssue({
          code: "custom",
          message: "must be a comma-separated list of origins such as https://app.example.com",
        })
        return z.NEVER
      }
      origins.add(url.origin)
    }
    return [...origins]
  })

/** On/off switch. Anything but these words is an error, never a silent "off". */
const onOff = z
  .enum(["true", "false", "1", "0"])
  .transform((value) => value === "true" || value === "1")
const flag = onOff.default(false)

/**
 * Central environment schema. Every app validates at startup via
 * `loadEnv()` / `requireEnv()` and refuses to run on a bad value.
 *
 * The defaults are for development and tests only. Production has its own,
 * stricter rules in `productionProblems`.
 */
export const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

  APP_URL: z.string().url().default("http://localhost:3000"),
  API_URL: z.string().url().default("http://localhost:4000"),
  WEB_PORT: z.coerce.number().int().positive().default(3000),
  API_PORT: z.coerce.number().int().positive().default(4000),
  /** Where the background worker answers `GET /health`. */
  WORKER_HEALTH_PORT: z.coerce.number().int().positive().default(4200),

  DATABASE_URL: z
    .string()
    .min(1, "DATABASE_URL is required")
    .default("postgres://unsealed_crm:unsealed_crm_dev@localhost:5442/unsealed_crm"),
  /**
   * Connections each process may open. All processes together have to stay
   * below the server's `max_connections`.
   */
  DATABASE_POOL_MAX: z.coerce.number().int().positive().default(10),
  /** A statement that runs longer is cancelled. 0 = no limit. */
  DATABASE_STATEMENT_TIMEOUT_MS: z.coerce.number().int().min(0).default(30_000),
  REDIS_URL: z.string().min(1).default("redis://localhost:6379"),

  /** Where our servers reach the file storage. */
  STORAGE_ENDPOINT: z.string().min(1).default("http://localhost:9000"),
  /**
   * Where browsers reach it, when that is another address: they send files
   * straight to the storage and fetch them there. Empty = the same one.
   */
  STORAGE_PUBLIC_ENDPOINT: z
    .url({ protocol: /^https?$/, error: "must be a full http(s) address" })
    .optional(),
  STORAGE_REGION: z.string().min(1).default("us-east-1"),
  STORAGE_BUCKET: z.string().min(1).default("unsealed-crm"),
  STORAGE_ACCESS_KEY: z.string().min(1).default("minioadmin"),
  STORAGE_SECRET_KEY: z.string().min(1).default("minioadmin"),
  STORAGE_FORCE_PATH_STYLE: z
    .union([z.boolean(), z.string()])
    .transform((v) => v === true || v === "true")
    .default(true),
  /** Largest single file a person may upload, in megabytes. */
  STORAGE_MAX_FILE_MB: z.coerce.number().int().min(1).max(5_120).default(25),
  /** What all files of one workspace may take up together, in megabytes. 0 = no limit. */
  STORAGE_WORKSPACE_LIMIT_MB: z.coerce.number().int().min(0).default(10_240),

  /**
   * Seals stored third-party credentials (AI provider keys, webhook secrets).
   * Changing it makes everything sealed with the old value unreadable.
   */
  ENCRYPTION_KEY: z
    .string()
    .min(32, "must be at least 32 characters. Generate one with: openssl rand -hex 32")
    .default(DEV_ENCRYPTION_KEY),

  /** Lets `x-dev-session: 1` sign in as an owner. Local work only. */
  ALLOW_DEV_SESSION: flag,
  /**
   * How many of our own servers in front of the API write `X-Forwarded-For`:
   * a reverse proxy, or the web app where it forwards `/api`. 0 means the
   * header is ignored, because then the caller wrote it.
   */
  TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).max(10).default(0),
  /** Web origins allowed to call the API besides APP_URL. */
  CORS_ORIGINS: originList,
  /** Who may create a workspace from the sign-up page. */
  SIGNUP_MODE: z.enum(["open", "invite_only", "closed"]).default("open"),

  /** Where error reports go. Unset means they are only logged. */
  SENTRY_DSN: z
    .string()
    .refine(isSentryDsn, "must be a Sentry DSN such as https://key@host/123")
    .optional(),
  /** Version or commit shown next to logs and error reports. */
  RELEASE_VERSION: z.string().max(200).optional(),

  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  MICROSOFT_CLIENT_ID: z.string().optional(),
  MICROSOFT_CLIENT_SECRET: z.string().optional(),

  /**
   * System email: password resets, invites, portal sign-in links and
   * notifications, sent by `@unsealed-crm/mailer` from the product's own
   * address. Mail people write to their contacts goes through the provider
   * their workspace connected and never uses these.
   *
   * Nothing set: development prints mail to the log, production turns mail
   * off and callers get `MAIL_NOT_CONFIGURED`. With a real transport,
   * `loadEnv()` also refuses a missing or malformed EMAIL_FROM.
   */
  EMAIL_FROM: z.string().optional(),
  RESEND_API_KEY: z.string().optional(),
  SMTP_HOST: z.string().trim().optional(),
  SMTP_PORT: z.coerce.number().int().min(1).max(65_535).optional(),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  /** true = TLS from the first byte. Unset = that on port 465, STARTTLS on any other port. */
  SMTP_SECURE: onOff.optional(),
  /** Overrides the choice made from the credentials above. */
  MAIL_TRANSPORT: z.enum(["resend", "smtp", "console"]).optional(),

  OPENAI_API_KEY: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),

  /**
   * AI provider (spec 34-ai-assistant). One OpenAI-compatible endpoint
   * covers OpenAI, OpenRouter, gateways and local Ollama/vLLM, so there is
   * one base URL and one key rather than a variable per vendor.
   *
   * `AI_USER_AGENT` is NOT cosmetic: some gateways authorise on the client
   * identity as well as the bearer token and answer `unauthorized client
   * detected` when it is missing or unrecognised. It is sent on every
   * request (see `createOpenAiCompatibleAiProvider`).
   *
   * `AI_API_KEY` and `AI_DEFAULT_MODEL` stay optional so the rest of the
   * app boots without an AI provider; the assistant endpoints answer 503
   * `AI_PROVIDER_NOT_CONFIGURED` until both are set. The key is never
   * logged, echoed in an error, or written to an audit row.
   */
  AI_BASE_URL: z.string().url().default("https://api.openai.com/v1"),
  AI_API_KEY: z.string().optional(),
  AI_DEFAULT_MODEL: z.string().optional(),
  AI_USER_AGENT: z.string().min(1).default("unsealed-crm/0.1"),
  AI_REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().max(600_000).default(60_000),
  /** Tokens each workspace may use per UTC month. 0 = no limit. A system admin can override it. */
  AI_WORKSPACE_MONTHLY_TOKEN_LIMIT: z.coerce.number().int().min(0).default(0),

  MCP_PORT: z.coerce.number().int().positive().default(4100),
})

export type Env = z.infer<typeof envSchema>

type EnvSource = Record<string, string | undefined>

/**
 * `FOO=` in a `.env` or compose file means "not set". Without this a blank
 * line would count as a value and skip the "is it missing?" checks below.
 */
function withoutBlanks(source: EnvSource): EnvSource {
  return Object.fromEntries(Object.entries(source).filter(([, value]) => value?.trim()))
}

function usesDevDatabasePassword(databaseUrl: string): boolean {
  try {
    const url = new URL(databaseUrl)
    const password = url.password || url.searchParams.get("password") || ""
    return decodeURIComponent(password) === DEV_DATABASE_PASSWORD
  } catch {
    // Connection strings the URL parser rejects, such as multi-host ones.
    return databaseUrl.includes(`:${DEV_DATABASE_PASSWORD}@`)
  }
}

/**
 * What production must not run with. Looks at what was actually SET, not at
 * the parsed result, because a missing value has already become its public
 * development default by then. Messages never include the value itself.
 */
function productionProblems(source: EnvSource): Map<string, string> {
  const problems = new Map<string, string>()
  const generate = "Generate one with: openssl rand -hex 32"

  const key = source.ENCRYPTION_KEY
  if (!key) {
    problems.set("ENCRYPTION_KEY", `is required in production. ${generate}`)
  } else if (/^(.)\1*$/.test(key) || /^change-?me/i.test(key)) {
    // The old built-in defaults were one letter repeated 64 times.
    problems.set("ENCRYPTION_KEY", `is a published example value. ${generate}`)
  }

  if (!source.DATABASE_URL) {
    problems.set("DATABASE_URL", "is required in production")
  } else if (usesDevDatabasePassword(source.DATABASE_URL)) {
    problems.set("DATABASE_URL", "still uses the development password")
  }

  for (const name of ["STORAGE_ACCESS_KEY", "STORAGE_SECRET_KEY"]) {
    if (!source[name]) problems.set(name, "is required in production")
    else if (source[name] === DEV_STORAGE_CREDENTIAL) {
      problems.set(name, `is still the MinIO default (${DEV_STORAGE_CREDENTIAL})`)
    }
  }

  const storageForBrowsers = source.STORAGE_PUBLIC_ENDPOINT
    ? "STORAGE_PUBLIC_ENDPOINT"
    : "STORAGE_ENDPOINT"
  const storageAddress = source[storageForBrowsers]
  if (
    storageAddress &&
    URL.canParse(storageAddress) &&
    source.APP_URL?.startsWith("https:") &&
    !isLoopbackUrl(source.APP_URL)
  ) {
    const another =
      storageForBrowsers === "STORAGE_ENDPOINT"
        ? "Browsers load files from it, so set STORAGE_PUBLIC_ENDPOINT to its public https address"
        : "Browsers load files from it, so it must be a public https address"
    // Storage on this machine works for us and for /ready. A browser would look on its own machine.
    if (isLoopbackUrl(storageAddress)) {
      problems.set(storageForBrowsers, `only works on this server. ${another}`)
    } else if (!isHttpsOrLoopback(storageAddress)) {
      problems.set(storageForBrowsers, `is not https. ${another}`)
    }
  }

  if (!source.APP_URL) {
    problems.set("APP_URL", "is required in production: the public https address of the web app")
  } else if (URL.canParse(source.APP_URL) && !isHttpsOrLoopback(source.APP_URL)) {
    problems.set("APP_URL", "must be an https address in production")
  }

  if (source.ALLOW_DEV_SESSION === "true" || source.ALLOW_DEV_SESSION === "1") {
    problems.set(
      "ALLOW_DEV_SESSION",
      "must not be on in production: it signs anyone in without a password",
    )
  }

  const extraOrigins = (source.CORS_ORIGINS ?? "").split(",").map((origin) => origin.trim())
  if (extraOrigins.some((origin) => URL.canParse(origin) && !isHttpsOrLoopback(origin))) {
    problems.set("CORS_ORIGINS", "must only list https addresses in production")
  }

  return problems
}

let cached: Env | null = null

/**
 * Parse + validate `process.env` (Bun exposes `.env` via `Bun.env`).
 *
 * The production rules live here rather than in one app's entrypoint so the
 * API, the worker, MCP and every tool that opens the database through
 * `getDb()` get the same refusal. Every problem is reported at once: fixing
 * a deployment one restart per mistake is miserable.
 */
export function loadEnv(source: EnvSource = process.env): Env {
  if (cached) return cached
  const given = withoutBlanks(source)
  const parsed = envSchema.safeParse(given)

  const problems = new Map<string, string>()
  for (const issue of parsed.success ? [] : parsed.error.issues) {
    const name = issue.path.join(".")
    if (!problems.has(name)) problems.set(name, issue.message)
  }
  if (given.NODE_ENV === "production") {
    for (const [name, problem] of productionProblems(given)) problems.set(name, problem)
  }

  const mailProblems = parsed.success ? mailEnvProblems(parsed.data) : []

  if (!parsed.success || problems.size > 0 || mailProblems.length > 0) {
    const order = Object.keys(envSchema.shape)
    const lines = [...problems]
      .sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))
      .map(([name, problem]) => `${name}: ${problem}`)
      .concat(mailProblems)
      .map((line) => `- ${line}`)
    throw new Error(`Invalid environment configuration:\n${lines.join("\n")}`)
  }
  cached = parsed.data
  return cached
}

/** Validate at startup; throws on failure. Use in every app entrypoint. */
export function requireEnv(source?: EnvSource): Env {
  cached = null
  return loadEnv(source)
}

/** Test helper: reset the cached env between tests. */
export function __resetEnvCache(): void {
  cached = null
}
