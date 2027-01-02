import { describe, expect, test } from "bun:test"
import { __resetEnvCache, loadEnv } from "./env"

describe("config/env", () => {
  test("loads defaults for local development", () => {
    __resetEnvCache()
    const env = loadEnv({} as Record<string, string | undefined>)
    expect(env.API_PORT).toBe(4000)
    expect(env.STORAGE_BUCKET).toBe("unsealed-crm")
  })

  test("database pool settings have defaults and refuse nonsense", () => {
    __resetEnvCache()
    const env = loadEnv({})
    expect(env.DATABASE_POOL_MAX).toBe(10)
    expect(env.DATABASE_STATEMENT_TIMEOUT_MS).toBe(30_000)
    __resetEnvCache()
    expect(loadEnv({ DATABASE_STATEMENT_TIMEOUT_MS: "0" }).DATABASE_STATEMENT_TIMEOUT_MS).toBe(0)
    __resetEnvCache()
    expect(() => loadEnv({ DATABASE_POOL_MAX: "0" })).toThrow("DATABASE_POOL_MAX")
    __resetEnvCache()
  })

  test("rejects a short SESSION_SECRET", () => {
    __resetEnvCache()
    expect(() => loadEnv({ SESSION_SECRET: "short" })).toThrow()
    __resetEnvCache()
  })
})
