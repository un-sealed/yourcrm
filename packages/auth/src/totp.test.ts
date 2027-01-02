import { describe, expect, test } from "bun:test"
import { generateTotpSecret, matchTotpStep, otpauthUrl, totpCode, totpStepAt } from "./totp"

/** RFC 6238, appendix B (SHA-1): the secret is the text "12345678901234567890". */
const RFC_SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"

describe("auth/totp", () => {
  test("gives the codes of the RFC", () => {
    // The RFC lists eight digits; apps show the last six.
    const vectors: [seconds: number, code: string][] = [
      [59, "287082"],
      [1_111_111_109, "081804"],
      [1_111_111_111, "050471"],
      [1_234_567_890, "005924"],
      [2_000_000_000, "279037"],
      [20_000_000_000, "353130"],
    ]
    for (const [seconds, code] of vectors) {
      expect(totpCode(RFC_SECRET, totpStepAt(seconds * 1000))).toBe(code)
    }
  })

  test("accepts the code before and after, and nothing further away", () => {
    const now = 1_234_567_890_000
    const step = totpStepAt(now)
    for (const near of [step - 1, step, step + 1]) {
      expect(matchTotpStep(RFC_SECRET, totpCode(RFC_SECRET, near), now)).toBe(near)
    }
    for (const far of [step - 2, step + 2]) {
      expect(matchTotpStep(RFC_SECRET, totpCode(RFC_SECRET, far), now)).toBeNull()
    }
    for (const typed of ["", "12345", "abcdef"]) {
      expect(matchTotpStep(RFC_SECRET, typed, now)).toBeNull()
    }
  })

  test("a new secret has 160 random bits in base32", () => {
    const secrets = new Set(Array.from({ length: 50 }, generateTotpSecret))
    expect(secrets.size).toBe(50)
    for (const secret of secrets) expect(secret).toMatch(/^[A-Z2-7]{32}$/)
  })

  test("the address in the QR code cannot change what it says", () => {
    const url = new URL(otpauthUrl("SECRET", "a&secret=EVIL@example.com"))
    expect(url.searchParams.getAll("secret")).toEqual(["SECRET"])
    expect(decodeURIComponent(url.pathname)).toBe("/Unsealed CRM:a&secret=EVIL@example.com")
  })
})
