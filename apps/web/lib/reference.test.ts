import { describe, expect, test } from "bun:test"
import { newReference } from "./reference"

describe("newReference", () => {
  test("is short, readable on the phone and accepted by the API as a request id", () => {
    for (let i = 0; i < 200; i++) {
      expect(newReference()).toMatch(/^[2-9A-HJKMNP-TV-Z]{4}-[2-9A-HJKMNP-TV-Z]{4}$/)
    }
  })

  test("two errors never share one", () => {
    const made = new Set(Array.from({ length: 1000 }, newReference))
    expect(made.size).toBe(1000)
  })
})
