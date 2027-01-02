import { describe, expect, test } from "bun:test"
import { z } from "zod"
import { assertSeedAllowed, SeedRefusedError, seedFailure } from "./seed-guard"

describe("seed guard", () => {
  test("refuses in production", () => {
    expect(() => assertSeedAllowed({ NODE_ENV: "production" })).toThrow(SeedRefusedError)
  })

  test("only the exact override lets it through", () => {
    for (const SEED_ALLOW_PRODUCTION of ["", "0", "false", "true", "yes"]) {
      expect(() => assertSeedAllowed({ NODE_ENV: "production", SEED_ALLOW_PRODUCTION })).toThrow(
        "SEED_ALLOW_PRODUCTION=1",
      )
    }
    expect(() =>
      assertSeedAllowed({ NODE_ENV: "production", SEED_ALLOW_PRODUCTION: "1" }),
    ).not.toThrow()
  })

  test("runs everywhere else, as on CI where NODE_ENV is not set", () => {
    for (const NODE_ENV of [undefined, "", "development", "test"]) {
      expect(() => assertSeedAllowed({ NODE_ENV })).not.toThrow()
    }
  })

  test("refuses a database on another computer, and names it without the password", () => {
    const remote = {
      "db.example.com": "postgres://crm:s3cret@db.example.com:5432/crm",
      "10.0.0.5:5432": "postgresql://crm:s3cret@10.0.0.5:5432/crm?sslmode=require",
      // A name that only starts like this computer, and a list with one foreign host.
      "localhost.example.com": "postgres://crm:s3cret@localhost.example.com/crm",
      "replica.example.com:5433": "postgres://crm:s3cret@localhost,replica.example.com:5433/crm",
    }
    for (const [host, DATABASE_URL] of Object.entries(remote)) {
      let message = ""
      try {
        assertSeedAllowed({ DATABASE_URL })
      } catch (err) {
        if (err instanceof SeedRefusedError) message = err.message
      }
      expect(message).toContain(`another computer (${host}`)
      expect(message).not.toContain("s3cret")
      expect(() => assertSeedAllowed({ DATABASE_URL, SEED_ALLOW_PRODUCTION: "1" })).not.toThrow()
    }
  })

  test("a database on this computer is fine, whatever its port or spelling", () => {
    for (const DATABASE_URL of [
      "postgres://crm:p%40ss@localhost:5442/crm",
      "postgres://crm:pass@127.0.0.1:5452/crm",
      "postgres://crm:pass@[::1]:5432/crm",
      "postgres://crm@%2Fvar%2Frun%2Fpostgresql/crm",
      "postgres:///crm",
    ]) {
      expect(() => assertSeedAllowed({ DATABASE_URL })).not.toThrow()
    }
  })

  test("a refusal is printed as a sentence, a real failure with its stack", () => {
    const failure = new Error("connection refused")
    expect(seedFailure(failure)).toBe(failure)
    expect(seedFailure(new SeedRefusedError("It is a live server"))).toBeTypeOf("string")
  })
})

describe("seed ids", () => {
  test("every id written out in the seeds is a valid RFC 4122 uuid", async () => {
    for (const file of ["seed.ts", "seed-demo.ts"]) {
      const source = await Bun.file(new URL(file, import.meta.url)).text()
      const ids = source.match(/\b[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\b/gi) ?? []
      expect(ids.length).toBeGreaterThan(0)
      expect(ids.filter((id) => !z.uuid().safeParse(id).success)).toEqual([])
    }
  })
})
