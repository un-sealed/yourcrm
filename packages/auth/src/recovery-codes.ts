import { createHash, randomInt } from "node:crypto"

/**
 * Recovery codes: what somebody types when their phone is gone. Sixteen
 * characters are 80 random bits, far beyond guessing even for somebody who
 * has the stored hashes, so a fast hash is enough.
 */

export const RECOVERY_CODE_COUNT = 10

/** No 0/O and no 1/I: these are read from paper. */
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
const LENGTH = 16

export function generateRecoveryCodes(): string[] {
  return Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    const code = Array.from({ length: LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join("")
    return (code.match(/.{4}/g) ?? []).join("-")
  })
}

/** What was typed, without the dashes and spaces; null when it cannot be a code. */
export function parseRecoveryCode(input: string): string | null {
  const code = input.toUpperCase().replace(/[\s-]/g, "")
  return code.length === LENGTH && [...code].every((char) => ALPHABET.includes(char)) ? code : null
}

/** Bound to the person, so equal codes of two people do not look equal. */
export function hashRecoveryCode(userId: string, code: string): string {
  const normalized = parseRecoveryCode(code) ?? ""
  return createHash("sha256").update(`recovery-code:${userId}:${normalized}`).digest("hex")
}
