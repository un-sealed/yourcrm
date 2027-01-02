import { createHmac, randomBytes, timingSafeEqual } from "node:crypto"

/**
 * Time-based one-time codes (RFC 6238), as every authenticator app makes
 * them: HMAC-SHA1, 30 seconds, 6 digits. Apps ignore other settings, so these
 * are fixed.
 */

const STEP_MS = 30_000
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"

/** 20 random bytes in base32, the form people type and apps read. */
export function generateTotpSecret(): string {
  const bytes = randomBytes(20)
  let bits = ""
  for (const byte of bytes) bits += byte.toString(2).padStart(8, "0")
  return (bits.match(/.{5}/g) ?? []).map((five) => ALPHABET[Number.parseInt(five, 2)]).join("")
}

function decodeBase32(secret: string): Buffer {
  let bits = ""
  for (const char of secret.toUpperCase().replace(/[\s=-]/g, "")) {
    const value = ALPHABET.indexOf(char)
    if (value === -1) throw new Error("not a base32 secret")
    bits += value.toString(2).padStart(5, "0")
  }
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)))
}

export function totpStepAt(now: number): number {
  return Math.floor(now / STEP_MS)
}

export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step))
  const digest = createHmac("sha1", decodeBase32(secret)).update(counter).digest()
  const value = digest.readUInt32BE(digest.readUInt8(19) & 0x0f) & 0x7fffffff
  return String(value % 1_000_000).padStart(6, "0")
}

/**
 * The time step `code` belongs to, or null. One step either way is accepted,
 * because clocks differ and people need a moment to type.
 */
export function matchTotpStep(secret: string, code: string, now: number): number | null {
  const typed = Buffer.from(code.padEnd(6).slice(0, 6))
  const current = totpStepAt(now)
  let match: number | null = null
  for (const step of [current - 1, current, current + 1]) {
    if (timingSafeEqual(Buffer.from(totpCode(secret, step)), typed)) match = step
  }
  return match
}

/** What the QR code says. The issuer and the address are what the app shows. */
export function otpauthUrl(secret: string, email: string, issuer = "Unsealed CRM"): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(email)}`
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}`
}
