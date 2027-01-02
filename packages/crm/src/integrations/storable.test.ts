import { describe, expect, test } from "bun:test"
import { toStorable } from "./storable"

describe("integrations/storable", () => {
  test("drops U+0000 and replaces half an emoji, in keys and at any depth", () => {
    expect(
      toStorable<unknown>({
        subject: "Invoice\u0000 42",
        "ke\u0000y": ["cut \ud83d", { deep: "\udc4b cut" }],
      }),
    ).toEqual({ subject: "Invoice 42", key: ["cut \uFFFD", { deep: "\uFFFD cut" }] })
  })

  test("leaves everything else alone", () => {
    const at = new Date("2027-01-02T09:00:00Z")
    const input = { text: "Grüße 👋\r\n\ttab", at, count: 3, none: null, missing: undefined }
    expect(toStorable(input)).toEqual(input)
    expect(toStorable(input).at).toBe(at)
    expect(toStorable("plain")).toBe("plain")
  })

  test("a key named like the prototype stays an ordinary key", () => {
    const parsed = JSON.parse('{"__proto__": {"admin": true}}') as Record<string, unknown>
    const stored = toStorable(parsed)
    expect(Object.keys(stored)).toEqual(["__proto__"])
    expect(Object.getPrototypeOf(stored)).toBe(Object.prototype)
  })
})
