import { createHash } from "node:crypto"
import { parseMailbox, type Mailbox } from "@unsealed-crm/config"
import { MailSendError } from "./errors"
import type { SystemEmail } from "./types"

/**
 * The single gate every transport sends through. What leaves here cannot
 * add a header or a recipient: addresses are one parsed mailbox each, the
 * subject is one line, and tag and key are limited to safe characters.
 */
export type PreparedEmail = {
  to: Mailbox
  replyTo: Mailbox | null
  subject: string
  html: string
  text: string
  tag: string | null
  idempotencyKey: string | null
}

const MAX_SUBJECT_LENGTH = 250

/** Resend's limits for both values. */
const MAX_TAG_LENGTH = 256
const PLAIN_KEY = /^[\x21-\x7e]{1,256}$/

/**
 * Headers every system email carries: they stop vacation replies and
 * out-of-office loops from answering a password reset.
 */
export const AUTOMATED_HEADERS: Readonly<Record<string, string>> = {
  "Auto-Submitted": "auto-generated",
  "X-Auto-Response-Suppress": "All",
}

export function prepareSystemEmail(email: SystemEmail): PreparedEmail {
  const to = parseMailbox(email.to)
  if (!to) throw refused("The recipient is not one valid email address")
  const replyTo = email.replyTo === undefined ? null : parseMailbox(email.replyTo)
  if (email.replyTo !== undefined && !replyTo) {
    throw refused("The reply address is not one valid email address")
  }
  const subject = [...singleLine(email.subject)].slice(0, MAX_SUBJECT_LENGTH).join("")
  if (!subject) throw refused("The email has no subject")
  if (!email.html.trim() || !email.text.trim()) {
    throw refused("The email needs both an HTML and a text version")
  }
  return {
    to,
    replyTo,
    subject,
    html: email.html,
    text: email.text,
    tag: email.tag ? safeTag(email.tag) : null,
    idempotencyKey: email.idempotencyKey ? safeKey(email.idempotencyKey) : null,
  }
}

/** Collapse line breaks and other control characters, so text stays one header line. */
export function singleLine(value: string): string {
  return value.replace(/[\p{Cc}\u2028\u2029]+/gu, " ").trim()
}

/** `Name <address>` with the name quoted when it holds anything beyond plain words. */
export function formatMailbox(mailbox: Mailbox): string {
  if (!mailbox.name) return mailbox.address
  const name = singleLine(mailbox.name)
  const plain = /^[\p{L}\p{N} '!&+/_-]+$/u.test(name)
  return `${plain ? name : `"${name.replace(/["\\]/g, "\\$&")}"`} <${mailbox.address}>`
}

/** The part after the `@`, which every address that got through `parseMailbox` has. */
export function domainOf(mailbox: Mailbox): string {
  return mailbox.address.slice(mailbox.address.lastIndexOf("@") + 1).toLowerCase()
}

/** The key becomes an HTTP header, so one that is too long or not plain ASCII is hashed. */
function safeKey(key: string): string {
  return PLAIN_KEY.test(key) ? key : createHash("sha256").update(key).digest("hex")
}

export function safeTag(tag: string): string {
  return tag.replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, MAX_TAG_LENGTH)
}

function refused(reason: string): MailSendError {
  return new MailSendError(reason, { retryable: false })
}
