import { describe, expect, test } from "bun:test"
import { describeDevice } from "./device"
import { generateRecoveryCodes, hashRecoveryCode, parseRecoveryCode } from "./recovery-codes"
import { createSecretBox } from "./secret-box"
import { generateSessionToken, hashAccountToken } from "./tokens"

const KEY = "k".repeat(32)

describe("auth/secret-box", () => {
  test("opens only for the person it was sealed for, with the same key", () => {
    const box = createSecretBox(KEY)
    const sealed = box.seal("JBSWY3DPEHPK3PXP", "two-step:ada")
    expect(sealed).not.toContain("JBSWY3DPEHPK3PXP")
    expect(box.open(sealed, "two-step:ada")).toBe("JBSWY3DPEHPK3PXP")
    expect(() => box.open(sealed, "two-step:eve")).toThrow()
    expect(() => createSecretBox("x".repeat(32)).open(sealed, "two-step:ada")).toThrow()
  })

  test("never gives the same text twice and notices every change", () => {
    const box = createSecretBox(KEY)
    const sealed = box.seal("secret", "a")
    expect(box.seal("secret", "a")).not.toBe(sealed)
    const [version, iv, text, tag] = sealed.split(".")
    const other = Buffer.from("zzzzzz").toString("base64url")
    for (const changed of [
      [version, iv, other, tag].join("."),
      [version, iv, text, tag?.slice(0, 6)].join("."),
      [version, iv, text].join("."),
      "",
    ]) {
      expect(() => box.open(changed, "a")).toThrow()
    }
  })

  test("refuses a key that is too short", () => {
    expect(() => createSecretBox("short")).toThrow()
  })
})

describe("auth/recovery codes", () => {
  test("ten different codes, readable from paper", () => {
    const codes = generateRecoveryCodes()
    expect(new Set(codes).size).toBe(10)
    for (const code of codes) expect(code).toMatch(/^([A-HJ-NP-Z2-9]{4}-){3}[A-HJ-NP-Z2-9]{4}$/)
  })

  test("accepts small letters, spaces and missing dashes", () => {
    const [code = ""] = generateRecoveryCodes()
    const typed = ` ${code.toLowerCase().replaceAll("-", " ")} `
    expect(parseRecoveryCode(typed)).toBe(code.replaceAll("-", ""))
    expect(hashRecoveryCode("ada", typed)).toBe(hashRecoveryCode("ada", code))
    expect(hashRecoveryCode("eve", code)).not.toBe(hashRecoveryCode("ada", code))
    for (const wrong of ["", "123456", code.slice(1), `${code}A`, code.replace(/^./, "0")]) {
      expect(parseRecoveryCode(wrong)).toBeNull()
    }
  })
})

describe("auth/account tokens", () => {
  test("a token is worth nothing for another purpose", () => {
    const token = generateSessionToken()
    expect(hashAccountToken("email_verify", token)).not.toBe(
      hashAccountToken("password_reset", token),
    )
  })
})

describe("auth/device", () => {
  test("names the browsers and systems people have", () => {
    const names: [string, string][] = [
      [
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
        "Chrome on Windows",
      ],
      [
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0",
        "Edge on Windows",
      ],
      [
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
        "Safari on Mac",
      ],
      [
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0.0.0 Mobile/15E148 Safari/604.1",
        "Chrome on iPhone",
      ],
      [
        "Mozilla/5.0 (Linux; Android 15; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36",
        "Samsung Internet on Android",
      ],
      [
        "Mozilla/5.0 (X11; Linux x86_64; rv:143.0) Gecko/20100101 Firefox/143.0",
        "Firefox on Linux",
      ],
      ["curl/8.9.1", "Unknown device"],
      ["", "Unknown device"],
    ]
    for (const [userAgent, name] of names) expect(describeDevice(userAgent)).toBe(name)
    expect(describeDevice(null)).toBe("Unknown device")
  })
})
