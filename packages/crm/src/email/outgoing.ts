import { createHash } from "node:crypto"
import { EMAIL_OUTCOME_UNKNOWN } from "./transport-error"
import type { EmailMessageRecord } from "./types"

/**
 * The rules for sending an email at most once (spec 14-email).
 *
 * A job that crashed or timed out runs again and asks for the same email. It
 * names the email with an idempotency key, and the Message-ID is made from
 * that key. The column is unique per workspace, so the second call finds the
 * row of the first one and its state says what is safe:
 *
 *   sent, delivered, bounced   done, nothing goes out again
 *   failed                     the provider said no, so it can be tried again
 *   queued, or outcome unknown the provider may have it. Only a provider that
 *                              recognises a repeat may be asked a second time
 */

/** What a caller that sends by itself, such as a sequence or a campaign, adds to an email. */
export type EmailSendOptions = {
  /**
   * Names this one email, the same on every try, such as
   * `sequence:<enrollment>:<step>`. A repeated call returns or continues the
   * first email instead of sending another one.
   */
  idempotencyKey?: string
  /**
   * Adds the unsubscribe button that mail programs show (RFC 8058). A POST to
   * this address has to unsubscribe the person without asking anything else.
   */
  unsubscribeUrl?: string
}

/** Longer than any send takes, so a row this old was left behind by a crash. */
const LONGEST_SEND_MS = 5 * 60_000

/** Providers remember a key for 24 hours. An hour is left for clocks and queues. */
const REPEAT_WINDOW_MS = 23 * 3_600_000

const FALLBACK_DOMAIN = "unsealed.local"

/** The Message-ID of an email that has an idempotency key. */
export function emailMessageIdForKey(input: {
  workspaceId: string
  idempotencyKey: string
  domain?: string
}): string {
  const digest = createHash("sha256")
    .update(JSON.stringify([input.workspaceId, input.idempotencyKey]))
    .digest("hex")
  return `${digest.slice(0, 32)}@${input.domain ?? FALLBACK_DOMAIN}`
}

/** The provider has given its answer, and it will not get better by asking again. */
export function isEmailSettled(message: EmailMessageRecord): boolean {
  if (message.status === "queued") return typeof message.providerMessageId === "string"
  return message.status !== "failed"
}

/** The provider may have the email, and nobody knows. */
export function isEmailUndecided(message: EmailMessageRecord): boolean {
  return (
    !isEmailSettled(message) &&
    (message.status === "queued" || message.lastError === EMAIL_OUTCOME_UNKNOWN)
  )
}

/**
 * - `repeat`: ask again with the same provider key.
 * - `busy`: another call is sending it at this moment.
 * - `stop`: a second try could deliver it twice.
 */
export function emailRepeatDecision(
  message: EmailMessageRecord,
  input: { now: Date; idempotentSends: boolean },
): "repeat" | "busy" | "stop" {
  const age = (since: number | null) => (since === null ? Infinity : input.now.getTime() - since)
  // The current key was first used after the last clear answer, so this is
  // never younger than the key.
  const keyAge = age(timeOf(message, "lastErrorAt") ?? timeOf(message, "createdAt"))
  if (input.idempotentSends && keyAge < REPEAT_WINDOW_MS) return "repeat"
  if (message.status === "queued" && age(timeOf(message, "updatedAt")) < LONGEST_SEND_MS) {
    return "busy"
  }
  return "stop"
}

/**
 * The key a provider recognises a repeat by. It changes after every clear
 * "no": the answer is known then, and some providers would repeat it instead
 * of looking at the email again. `lastErrorAt` is left alone when the
 * outcome is unknown, which keeps the key.
 */
export function emailProviderKey(message: EmailMessageRecord): string {
  const refusedAt = timeOf(message, "lastErrorAt")
  return refusedAt === null ? `crm-${message.id}` : `crm-${message.id}-${refusedAt}`
}

/** Headers that are not about the conversation. */
export function emailExtraHeaders(options: EmailSendOptions): Record<string, string> {
  if (!options.unsubscribeUrl) return {}
  // `href` has no spaces, line breaks or angle brackets left in it.
  const { href, protocol } = new URL(options.unsubscribeUrl)
  if (protocol !== "https:" && protocol !== "http:") {
    throw new TypeError("unsubscribeUrl has to be a web address")
  }
  return {
    "List-Unsubscribe": `<${href}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  }
}

/** Stores hand out a `Date` or an ISO string. */
export function timeOf(message: EmailMessageRecord, key: string): number | null {
  const value = message[key]
  if (!(value instanceof Date) && typeof value !== "string") return null
  const time = new Date(value).getTime()
  return Number.isNaN(time) ? null : time
}
