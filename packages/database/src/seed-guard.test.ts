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

  test("a refusal is printed as a sentence, a real failure with its stack", () => {
    const failure = new Error("connection refused")
    expect(seedFailure(failure)).toBe(failure)
    expect(seedFailure(new SeedRefusedError())).toBeTypeOf("string")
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
