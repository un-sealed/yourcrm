import { afterEach, describe, expect, test } from "bun:test"
import { __resetEnvCache, isLoopbackUrl, loadEnv, requireEnv } from "./env"

afterEach(() => __resetEnvCache())

/** A production environment with nothing wrong with it. */
const PRODUCTION = {
  NODE_ENV: "production",
  APP_URL: "https://crm.example.com",
  DATABASE_URL: "postgres://crm:a-long-private-password@db:5432/crm",
  STORAGE_ACCESS_KEY: "AKIAEXAMPLE",
  STORAGE_SECRET_KEY: "storage-secret-value",
  ENCRYPTION_KEY: "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0",
}

/** The names `requireEnv` complains about, in the order it lists them. */
function refused(source: Record<string, string | undefined>): string[] {
  try {
    requireEnv(source)
    return []
  } catch (err) {
    return [...(err as Error).message.matchAll(/^- ([A-Z_]+): /gm)].map((match) => match[1] ?? "")
  }
}

function messageFor(source: Record<string, string | undefined>): string {
  try {
    requireEnv(source)
    return ""
  } catch (err) {
    return (err as Error).message
  }
}

describe("config/env development", () => {
  test("loads defaults for local development", () => {
    const env = loadEnv({})
    expect(env.API_PORT).toBe(4000)
    expect(env.STORAGE_BUCKET).toBe("unsealed-crm")
    expect(env.ENCRYPTION_KEY.length).toBeGreaterThanOrEqual(32)
  })

  test("file storage: one address unless browsers need another, and limits that can be lifted", () => {
    const plain = requireEnv({})
    expect(plain.STORAGE_PUBLIC_ENDPOINT).toBeUndefined()
    expect(plain.STORAGE_MAX_FILE_MB).toBe(25)
    expect(plain.STORAGE_WORKSPACE_LIMIT_MB).toBe(10_240)
    const set = requireEnv({
      STORAGE_PUBLIC_ENDPOINT: "https://files.example.com",
      STORAGE_MAX_FILE_MB: "100",
      STORAGE_WORKSPACE_LIMIT_MB: "0",
    })
    expect(set.STORAGE_PUBLIC_ENDPOINT).toBe("https://files.example.com")
    expect(set.STORAGE_MAX_FILE_MB).toBe(100)
    expect(set.STORAGE_WORKSPACE_LIMIT_MB).toBe(0)
    expect(() => requireEnv({ STORAGE_PUBLIC_ENDPOINT: "files.example.com" })).toThrow(
      "STORAGE_PUBLIC_ENDPOINT",
    )
    expect(() => requireEnv({ STORAGE_MAX_FILE_MB: "0" })).toThrow("STORAGE_MAX_FILE_MB")
  })

  test("database pool settings have defaults and refuse nonsense", () => {
    const env = loadEnv({})
    expect(env.DATABASE_POOL_MAX).toBe(10)
    expect(env.DATABASE_STATEMENT_TIMEOUT_MS).toBe(30_000)
    // 0 switches the limit off, the way Postgres reads it.
    expect(requireEnv({ DATABASE_STATEMENT_TIMEOUT_MS: "0" }).DATABASE_STATEMENT_TIMEOUT_MS).toBe(0)
    expect(refused({ DATABASE_POOL_MAX: "0" })).toEqual(["DATABASE_POOL_MAX"])
    expect(refused({ DATABASE_STATEMENT_TIMEOUT_MS: "soon" })).toEqual([
      "DATABASE_STATEMENT_TIMEOUT_MS",
    ])
  })

  test("the new settings default to the closed side", () => {
    const env = loadEnv({})
    expect(env.ALLOW_DEV_SESSION).toBe(false)
    expect(env.TRUSTED_PROXY_HOPS).toBe(0)
    expect(env.CORS_ORIGINS).toEqual([])
    expect(env.SIGNUP_MODE).toBe("open")
    expect(env.SENTRY_DSN).toBeUndefined()
    expect(env.RELEASE_VERSION).toBeUndefined()
  })

  test("published example values are fine outside production", () => {
    for (const NODE_ENV of ["development", "test", undefined]) {
      expect(refused({ NODE_ENV, ENCRYPTION_KEY: `change-me-${"x".repeat(40)}` })).toEqual([])
    }
  })

  test("rejects a short ENCRYPTION_KEY everywhere", () => {
    expect(refused({ ENCRYPTION_KEY: "short" })).toEqual(["ENCRYPTION_KEY"])
  })

  test("a blank line counts as not set", () => {
    const env = loadEnv({ SENTRY_DSN: "", STORAGE_BUCKET: " ", SMTP_PORT: "", CORS_ORIGINS: "" })
    expect(env.SENTRY_DSN).toBeUndefined()
    expect(env.STORAGE_BUCKET).toBe("unsealed-crm")
    expect(env.SMTP_PORT).toBeUndefined()
    expect(env.CORS_ORIGINS).toEqual([])
  })
})

describe("config/env parsing", () => {
  test("ALLOW_DEV_SESSION accepts only clear on/off words", () => {
    expect(requireEnv({ ALLOW_DEV_SESSION: "true" }).ALLOW_DEV_SESSION).toBe(true)
    expect(requireEnv({ ALLOW_DEV_SESSION: "1" }).ALLOW_DEV_SESSION).toBe(true)
    expect(requireEnv({ ALLOW_DEV_SESSION: "false" }).ALLOW_DEV_SESSION).toBe(false)
    expect(refused({ ALLOW_DEV_SESSION: "yes" })).toEqual(["ALLOW_DEV_SESSION"])
  })

  test("TRUSTED_PROXY_HOPS is a small whole number", () => {
    expect(requireEnv({ TRUSTED_PROXY_HOPS: "2" }).TRUSTED_PROXY_HOPS).toBe(2)
    for (const TRUSTED_PROXY_HOPS of ["-1", "1.5", "many", "99"]) {
      expect(refused({ TRUSTED_PROXY_HOPS })).toEqual(["TRUSTED_PROXY_HOPS"])
    }
  })

  test("CORS_ORIGINS becomes a list of exact origins", () => {
    const env = requireEnv({
      CORS_ORIGINS: " https://App.Example.com/ , http://localhost:5173,https://app.example.com",
    })
    expect(env.CORS_ORIGINS).toEqual(["https://app.example.com", "http://localhost:5173"])
  })

  test("CORS_ORIGINS rejects wildcards, paths and things that are not addresses", () => {
    for (const CORS_ORIGINS of [
      "*",
      "https://*.example.com",
      "https://example.com/app",
      "app.example.com",
      "ftp://example.com",
      "https://ok.example.com,nonsense",
    ]) {
      expect(refused({ CORS_ORIGINS })).toEqual(["CORS_ORIGINS"])
    }
  })

  test("SENTRY_DSN must carry a key and a project, over https", () => {
    const good = "https://abc123@errors.example.com/42"
    expect(requireEnv({ SENTRY_DSN: good }).SENTRY_DSN).toBe(good)
    expect(refused({ SENTRY_DSN: "http://abc123@127.0.0.1:4300/1" })).toEqual([])
    for (const SENTRY_DSN of [
      "https://errors.example.com/42",
      "https://abc123@errors.example.com/",
      "http://abc123@errors.example.com/42",
      "not-a-url",
    ]) {
      expect(refused({ SENTRY_DSN })).toEqual(["SENTRY_DSN"])
    }
  })

  test("SIGNUP_MODE rejects unknown words", () => {
    expect(requireEnv({ SIGNUP_MODE: "invite_only" }).SIGNUP_MODE).toBe("invite_only")
    expect(refused({ SIGNUP_MODE: "off" })).toEqual(["SIGNUP_MODE"])
  })

  test("isLoopbackUrl only matches this machine", () => {
    for (const url of ["http://localhost:3000", "http://127.0.0.1", "http://[::1]:80"]) {
      expect(isLoopbackUrl(url)).toBe(true)
    }
    for (const url of [
      "http://localhost.evil.example",
      "http://127.0.0.1.evil.example",
      "http://192.168.1.10",
      "localhost",
    ]) {
      expect(isLoopbackUrl(url)).toBe(false)
    }
  })
})

describe("config/env production", () => {
  test("a complete production environment starts", () => {
    expect(requireEnv(PRODUCTION).NODE_ENV).toBe("production")
  })

  test("http is accepted on this machine, for a local smoke test", () => {
    expect(refused({ ...PRODUCTION, APP_URL: "http://localhost:3000" })).toEqual([])
    expect(refused({ ...PRODUCTION, APP_URL: "http://127.0.0.1:3000" })).toEqual([])
  })

  test("lists every missing value at once", () => {
    expect(refused({ NODE_ENV: "production" })).toEqual([
      "APP_URL",
      "DATABASE_URL",
      "STORAGE_ACCESS_KEY",
      "STORAGE_SECRET_KEY",
      "ENCRYPTION_KEY",
    ])
  })

  test("lists production problems and plain mistakes together", () => {
    expect(
      refused({
        ...PRODUCTION,
        APP_URL: "http://crm.example.com",
        ENCRYPTION_KEY: "short",
        API_PORT: "not-a-port",
        ALLOW_DEV_SESSION: "true",
      }),
    ).toEqual(["APP_URL", "API_PORT", "ENCRYPTION_KEY", "ALLOW_DEV_SESSION"])
  })

  test.each([
    ["missing", undefined],
    ["blank", ""],
    ["too short", "a1b2c3d4e5f60718293a4b5c6d7e8f9"],
    ["the old built-in default", "y".repeat(64)],
    ["the old SESSION_SECRET default", "x".repeat(64)],
    [
      "the .env.example placeholder",
      "change-me-64-hex-chars-minimum-please-generate-a-real-secret-here",
    ],
  ])("refuses an ENCRYPTION_KEY that is %s", (_name, ENCRYPTION_KEY) => {
    expect(refused({ ...PRODUCTION, ENCRYPTION_KEY })).toEqual(["ENCRYPTION_KEY"])
  })

  test.each([
    "postgres://unsealed_crm:unsealed_crm_dev@localhost:5442/unsealed_crm",
    "postgres://unsealed_crm:unsealed%5Fcrm_dev@db/unsealed_crm",
    "postgres://db/unsealed_crm?user=crm&password=unsealed_crm_dev",
    "postgres://unsealed_crm:unsealed_crm_dev@db1:5432,db2:5432/unsealed_crm",
  ])("refuses the development database password in %s", (DATABASE_URL) => {
    expect(refused({ ...PRODUCTION, DATABASE_URL })).toEqual(["DATABASE_URL"])
  })

  test("a database merely NAMED like the development password is fine", () => {
    const DATABASE_URL = "postgres://crm:private@db:5432/unsealed_crm_dev"
    expect(refused({ ...PRODUCTION, DATABASE_URL })).toEqual([])
  })

  test("refuses the MinIO defaults, naming each variable", () => {
    expect(
      refused({
        ...PRODUCTION,
        STORAGE_ACCESS_KEY: "minioadmin",
        STORAGE_SECRET_KEY: "minioadmin",
      }),
    ).toEqual(["STORAGE_ACCESS_KEY", "STORAGE_SECRET_KEY"])
    expect(refused({ ...PRODUCTION, STORAGE_SECRET_KEY: "minioadmin" })).toEqual([
      "STORAGE_SECRET_KEY",
    ])
  })

  test("browsers must be able to load files from the storage address", () => {
    const inside = { STORAGE_ENDPOINT: "http://storage:9000" }
    const files = { STORAGE_PUBLIC_ENDPOINT: "https://files.example.com" }
    expect(refused({ ...PRODUCTION, ...inside })).toEqual(["STORAGE_ENDPOINT"])
    expect(refused({ ...PRODUCTION, ...inside, ...files })).toEqual([])
    expect(refused({ ...PRODUCTION, STORAGE_ENDPOINT: "https://s3.example.com" })).toEqual([])
    expect(
      refused({ ...PRODUCTION, ...files, STORAGE_PUBLIC_ENDPOINT: "http://files.example.com" }),
    ).toEqual(["STORAGE_PUBLIC_ENDPOINT"])

    // On the same server as the app. Healthy for us, and nowhere to be found for a browser.
    const sameServer = { STORAGE_ENDPOINT: "http://localhost:9000" }
    expect(refused({ ...PRODUCTION, ...sameServer })).toEqual(["STORAGE_ENDPOINT"])
    expect(refused({ ...PRODUCTION, ...sameServer, ...files })).toEqual([])
    const tryOut = { APP_URL: "http://localhost:3000" }
    expect(refused({ ...PRODUCTION, ...sameServer, ...tryOut })).toEqual([])
  })

  test("refuses plain http and the development sign-in", () => {
    expect(refused({ ...PRODUCTION, APP_URL: "http://crm.example.com" })).toEqual(["APP_URL"])
    expect(refused({ ...PRODUCTION, ALLOW_DEV_SESSION: "true" })).toEqual(["ALLOW_DEV_SESSION"])
    expect(refused({ ...PRODUCTION, ALLOW_DEV_SESSION: "false" })).toEqual([])
    expect(refused({ ...PRODUCTION, CORS_ORIGINS: "http://partner.example.com" })).toEqual([
      "CORS_ORIGINS",
    ])
  })

  test("never repeats a secret in the message", () => {
    const message = messageFor({
      ...PRODUCTION,
      APP_URL: "http://crm.example.com",
      ENCRYPTION_KEY: "hunter2-short-key",
      SENTRY_DSN: "https://errors.example.com/?token=leaky-token",
      DATABASE_URL: "postgres://crm:unsealed_crm_dev@private-host/crm",
    })
    expect(message).toContain("Invalid environment configuration")
    for (const secret of ["hunter2", "leaky-token", "private-host", "a-long-private-password"]) {
      expect(message).not.toContain(secret)
    }
  })
})
