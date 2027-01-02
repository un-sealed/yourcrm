import { createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import type { IntegrationWebhookSpecPort } from "./types"

/**
 * Inbound webhook signature verification.
 *
 * The FRAMEWORK verifies signatures, not providers: a provider only declares
 * which scheme it is sent with (`IntegrationWebhookSpecPort`), so every
 * connector gets the same constant-time check and there is one place to
 * audit.
 */

export type IntegrationSignatureAlgorithm = "sha1" | "sha256" | "sha512"

export type IntegrationSignatureEncoding = "hex" | "base64"

export type IntegrationSignatureInput = {
  /** The connection's stored `webhook_secret`, decrypted. */
  secret: string
  /** EXACT request bytes as received — re-serialising JSON breaks the HMAC. */
  rawBody: string
  algorithm: IntegrationSignatureAlgorithm
  encoding?: IntegrationSignatureEncoding
  /** Literal prefix in the header value, e.g. `sha256=`. */
  prefix?: string
}

export class IntegrationSignatureError extends Error {
  readonly code = "UNAUTHORIZED"
  constructor(message = "webhook signature verification failed") {
    super(message)
    this.name = "IntegrationSignatureError"
  }
}

/** Compute the expected signature header value (used by tests and senders). */
export function signIntegrationWebhookBody(input: IntegrationSignatureInput): string {
  const digest = createHmac(input.algorithm, input.secret)
    .update(input.rawBody, "utf8")
    .digest(input.encoding ?? "hex")
  return `${input.prefix ?? ""}${digest}`
}

/**
 * Constant-time signature check.
 *
 * Both sides are blinded through a per-call random-key HMAC before
 * comparison, so `timingSafeEqual` always sees two 32-byte buffers: neither
 * the byte values nor the LENGTH of the supplied signature can be recovered
 * by timing a series of requests. Returns false — never throws — for a
 * missing, malformed or wrong signature.
 */
export function verifyIntegrationWebhookSignature(
  input: IntegrationSignatureInput & { signature: string | null | undefined },
): boolean {
  const provided = input.signature?.trim()
  if (!provided || input.secret.length === 0) return false

  const prefix = input.prefix ?? ""
  if (prefix.length > 0 && !provided.startsWith(prefix)) return false

  return sameText(signIntegrationWebhookBody(input), provided)
}

function sameText(expected: string, provided: string): boolean {
  const blind = randomBytes(32)
  const fold = (value: string): Buffer => createHmac("sha256", blind).update(value, "utf8").digest()
  return timingSafeEqual(fold(expected), fold(provided))
}

/**
 * Verify or throw. The webhook route maps `IntegrationSignatureError` to 401:
 * an unverified caller is unauthenticated, not forbidden.
 */
export function requireIntegrationWebhookSignature(
  input: IntegrationSignatureInput & { signature: string | null | undefined },
): void {
  if (!verifyIntegrationWebhookSignature(input)) throw new IntegrationSignatureError()
}

/* -------------------------------- svix -------------------------------- */

/** How far a delivery's timestamp may be from now, as in Svix's own libraries. */
const SVIX_TOLERANCE_SECONDS = 5 * 60

/** The three headers Svix sends with a delivery. For tests and local tools. */
export function signIntegrationSvixWebhook(input: {
  secret: string
  id: string
  sentAt: Date
  rawBody: string
}): Record<string, string> {
  const key = svixKey(input.secret)
  if (!key) throw new IntegrationSignatureError("not a Svix signing secret")
  const timestamp = String(Math.floor(input.sentAt.getTime() / 1000))
  return {
    "svix-id": input.id,
    "svix-timestamp": timestamp,
    "svix-signature": `v1,${svixDigest(key, input.id, timestamp, input.rawBody)}`,
  }
}

/**
 * Check a Svix delivery. The signature covers the event id and the time of
 * this attempt as well, so neither can be changed, and a captured delivery
 * is worthless after a few minutes. While a secret is being replaced the
 * header holds one signature per secret, and any of them will do.
 */
export function verifyIntegrationSvixSignature(input: {
  secret: string
  headers: Readonly<Record<string, string>>
  rawBody: string
  now: Date
}): boolean {
  const id = input.headers["svix-id"]
  const timestamp = input.headers["svix-timestamp"]
  const signatures = input.headers["svix-signature"]
  const key = svixKey(input.secret)
  if (!id || !timestamp || !signatures || !key) return false
  if (!/^\d{1,12}$/.test(timestamp)) return false
  const distance = Math.abs(input.now.getTime() / 1000 - Number(timestamp))
  if (distance > SVIX_TOLERANCE_SECONDS) return false

  const expected = `v1,${svixDigest(key, id, timestamp, input.rawBody)}`
  return signatures.split(" ").some((signature) => sameText(expected, signature))
}

function svixDigest(key: Buffer, id: string, timestamp: string, rawBody: string): string {
  return createHmac("sha256", key).update(`${id}.${timestamp}.${rawBody}`, "utf8").digest("base64")
}

/** The part after `whsec_` is the key in base64. Null when it is not. */
function svixKey(secret: string): Buffer | null {
  const encoded = secret.trim().replace(/^whsec_/, "")
  if (!/^[A-Za-z0-9+/]{16,}={0,2}$/.test(encoded)) return null
  return Buffer.from(encoded, "base64")
}

/* ------------------------------ both kinds ----------------------------- */

/** Verify a delivery the way its provider signs, or throw {@link IntegrationSignatureError}. */
export function requireIntegrationWebhookAuthentic(
  spec: IntegrationWebhookSpecPort,
  delivery: {
    secret: string
    headers: Readonly<Record<string, string>>
    rawBody: string
    now: Date
  },
): void {
  if (spec.scheme === "svix") {
    if (!verifyIntegrationSvixSignature(delivery)) throw new IntegrationSignatureError()
    return
  }
  requireIntegrationWebhookSignature({
    secret: delivery.secret,
    rawBody: delivery.rawBody,
    algorithm: spec.algorithm,
    encoding: spec.encoding,
    prefix: spec.signaturePrefix,
    signature: delivery.headers[spec.signatureHeader.toLowerCase()],
  })
}
