/**
 * Which mail transport the environment selects, and whether it can work.
 *
 * Lives here and not in `@unsealed-crm/mailer` because `loadEnv()` has to
 * refuse a broken mail setup at startup: a missing sender address would
 * otherwise first show up when somebody waits for a password reset.
 */

export type MailTransportId = "resend" | "smtp" | "console" | "disabled"

/** The mail part of {@link Env}; `createMailTransport` accepts exactly this. */
export type MailEnv = {
  NODE_ENV: "development" | "test" | "production"
  MAIL_TRANSPORT?: "resend" | "smtp" | "console"
  EMAIL_FROM?: string
  RESEND_API_KEY?: string
  SMTP_HOST?: string
  SMTP_PORT?: number
  SMTP_USER?: string
  SMTP_PASS?: string
  SMTP_SECURE?: boolean
}

/**
 * `${SMTP_HOST:-}` in a compose file arrives as an empty string and means
 * "not set". Without this an empty SMTP_PORT would become port 0.
 */
export function unsetWhenBlank(value: unknown): unknown {
  return typeof value === "string" && value.trim() === "" ? undefined : value
}

/** `SMTP_SECURE=yes` must be an error, not a silent `false`. */
export function booleanFlag(value: unknown): unknown {
  const unset = unsetWhenBlank(value)
  if (typeof unset !== "string") return unset
  const text = unset.trim().toLowerCase()
  if (text === "true" || text === "1") return true
  if (text === "false" || text === "0") return false
  return unset
}

/**
 * MAIL_TRANSPORT wins; otherwise the credentials that are present decide.
 * Production with nothing configured is `disabled`, never `console`: a mail
 * printed to a log looks sent to the person waiting for it.
 */
export function selectMailTransport(env: MailEnv): MailTransportId {
  if (env.MAIL_TRANSPORT) return env.MAIL_TRANSPORT
  if (env.RESEND_API_KEY) return "resend"
  if (env.SMTP_HOST) return "smtp"
  return env.NODE_ENV === "production" ? "disabled" : "console"
}

/** Everything that would stop the selected transport from sending, in `loadEnv()`'s error format. */
export function mailEnvProblems(env: MailEnv): string[] {
  const transport = selectMailTransport(env)
  if (transport !== "resend" && transport !== "smtp") return []
  const problems: string[] = []

  if (transport === "resend" && !env.RESEND_API_KEY) {
    problems.push("RESEND_API_KEY: required when MAIL_TRANSPORT is resend")
  }
  if (transport === "smtp") {
    if (!env.SMTP_HOST) {
      problems.push("SMTP_HOST: required when MAIL_TRANSPORT is smtp")
    } else if (!isHostName(env.SMTP_HOST)) {
      problems.push("SMTP_HOST: must be a host name only, without smtp:// or a port")
    }
    if (Boolean(env.SMTP_USER) !== Boolean(env.SMTP_PASS)) {
      problems.push("SMTP_USER and SMTP_PASS: set both or neither")
    }
  }

  if (!env.EMAIL_FROM) {
    // A local mail catcher takes any sender, so development may leave it out.
    if (transport === "resend" || env.NODE_ENV === "production") {
      problems.push(`EMAIL_FROM: required to send email with ${transport}`)
    }
  } else if (!parseMailbox(env.EMAIL_FROM)) {
    problems.push('EMAIL_FROM: must be one address, such as "Unsealed CRM <hello@example.com>"')
  }
  return problems
}

/** One mailbox: an address and the optional name shown with it. */
export type Mailbox = { address: string; name: string | null }

/**
 * Read `a@b.example` or `Name <a@b.example>`. Returns null for anything
 * else: several addresses, line breaks (a header injection attempt) and
 * text around the address are refused, never repaired.
 */
export function parseMailbox(value: string): Mailbox | null {
  const text = value.trim()
  if (text.length > MAX_MAILBOX_LENGTH || CONTROL_CHARACTERS.test(text)) return null
  if (isEmailAddress(text)) return { address: text, name: null }
  const match = NAMED_MAILBOX.exec(text)
  const address = match?.[3]
  if (!match || !address || !isEmailAddress(address)) return null
  const name = (match[1]?.replace(/\\(.)/g, "$1") ?? match[2] ?? "").trim()
  return { address, name: name === "" || name === address ? null : name }
}

/** An address a mail server can deliver to: ASCII, one `@`, a domain with a dot. */
export function isEmailAddress(value: string): boolean {
  return value.length <= 254 && value.lastIndexOf("@") <= 64 && EMAIL_ADDRESS.test(value)
}

const MAX_MAILBOX_LENGTH = 512

// Includes the Unicode line separators, which some parsers treat as line ends.
const CONTROL_CHARACTERS = /[\p{Cc}\u2028\u2029]/u

/** `"Quoted, name" <address>` (group 1) or `Plain name <address>` (group 2). */
const NAMED_MAILBOX = /^(?:"((?:[^"\\]|\\.)*)"|([^<>"]*))\s*<([^<>\s]+)>$/

const EMAIL_ADDRESS =
  /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/

function isHostName(value: string): boolean {
  return /^[A-Za-z0-9.-]+$/.test(value) || /^\[?[0-9A-Fa-f:.]+\]?$/.test(value)
}
