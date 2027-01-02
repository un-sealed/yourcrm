import { describe, expect, test } from "bun:test"
import { DrizzleQueryError } from "drizzle-orm"
import {
  databaseErrorCode,
  isDatabaseUnavailable,
  isQueryError,
  isUniqueViolation,
} from "./postgres-errors"

const withCode = (code: string) => Object.assign(new Error("boom"), { code })

describe("database/postgres-errors", () => {
  test("finds the SQLSTATE behind drizzle's wrapper", () => {
    const wrapped = new DrizzleQueryError("insert ...", [], withCode("23505"))
    expect(databaseErrorCode(wrapped)).toBe("23505")
    expect(isUniqueViolation(wrapped)).toBe(true)
    expect(isUniqueViolation(withCode("23503"))).toBe(false)
  })

  test("knows a failed query, whose message is SQL, from a reason in words", () => {
    expect(isQueryError(new DrizzleQueryError("insert ...", [], withCode("23505")))).toBe(true)
    expect(isQueryError(new Error("name must be at most 255 characters"))).toBe(false)
  })

  test("returns null for anything that is not a database error", () => {
    expect(databaseErrorCode(new Error("plain"))).toBeNull()
    expect(databaseErrorCode("text")).toBeNull()
    expect(databaseErrorCode(undefined)).toBeNull()
  })

  test("tells a server that is still starting from one that said no", () => {
    expect(isDatabaseUnavailable(withCode("57P03"))).toBe(true)
    expect(isDatabaseUnavailable(withCode("ECONNREFUSED"))).toBe(true)
    expect(isDatabaseUnavailable(withCode("28P01"))).toBe(false)
    expect(isDatabaseUnavailable(withCode("3D000"))).toBe(false)
  })
})
