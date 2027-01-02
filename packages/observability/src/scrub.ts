/**
 * Removes secrets and personal data from anything about to be logged or sent
 * to an error tracker. CRM errors are full of both: a failed insert carries
 * the person's name and email, a failed provider call carries an API key.
 *
 * Two nets, because neither is enough alone: field NAMES catch values that
 * look like ordinary text, and PATTERNS catch the same data inside a message
 * somebody else wrote. Over-redacting a log line is cheap; leaking is not.
 */

export const REDACTED = "[redacted]"

const MAX_TEXT = 4_000
const MAX_STACK = 8_000
const MAX_DEPTH = 5
const MAX_ITEMS = 50

const SECRET_FIELD =
  /passw(or)?d|passphrase|pass$|secret|token|apikey|accesskey|privatekey|encryptionkey|authorization|cookie|credential|signature|dsn$|otp$/
const PERSONAL_FIELD =
  /email|phone|mobile|address|firstname|lastname|fullname|displayname|birth|useragent|bodytext|bodyhtml|^(client|caller|remote)?ip$/

/** `X-Api-Key`, `api_key` and `apiKey` are all the same field. */
function isPrivateField(name: string): boolean {
  const plain = name.toLowerCase().replace(/[^a-z0-9]/g, "")
  return SECRET_FIELD.test(plain) || PERSONAL_FIELD.test(plain)
}

/**
 * `token=…`, `password: …` and `"apiKey":"…"` inside a longer text. Values of
 * up to three characters stay: `token: }` is how a parser reports a typo.
 */
const NAMED_SECRET =
  /\b([\w-]{0,40}(?:passw(?:or)?d|passphrase|pass|secret|token|api[-_]?key|access[-_]?key|private[-_]?key|credential|signature|otp)["']?\s{0,5}[=:]\s{0,5}["']?)(?!\[redacted\])[^\s"',;&)}\]]{4,}/gi

const UUID = /[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/gi

/**
 * A long run of mixed letters and digits is a token or a hash. UUIDs stay:
 * they identify the record to look up and mean nothing outside the database.
 */
function redactLongTokens(text: string): string {
  return text.replace(/[A-Za-z0-9_-]{32,}/g, (run) => {
    const rest = run.replace(UUID, "")
    return rest.length >= 32 && /\d/.test(rest) && /[A-Za-z]/.test(rest) ? REDACTED : run
  })
}

/**
 * Every pattern has a bounded or consuming quantifier, so a hostile message
 * (browser reports come from anyone) cannot make this slow.
 */
export function scrubText(text: string, maxLength = MAX_TEXT): string {
  const short = text.length > maxLength ? `${text.slice(0, maxLength)}…` : text
  const cleaned = short
    // Drizzle appends every bound value to the message of a failed query.
    .replace(/\nparams: [\s\S]*$/, `\nparams: ${REDACTED}`)
    // Postgres quotes the offending value back: `... for type uuid: "Ada"`.
    .replace(/(invalid input (?:syntax|value) for [^:\n]{1,80}: )"[\s\S]*"/, `$1"${REDACTED}"`)
    .replace(/\b(Bearer|Basic) +[^\s"',]+/gi, `$1 ${REDACTED}`)
    .replace(/\b((?:ucrm|ycrm)_sk|sk|pk|ghp|xox[abp])[-_][A-Za-z0-9_-]{8,}/g, `$1_${REDACTED}`)
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9._-]+/g, REDACTED)
    // postgres://user:password@host, redis://:password@host, https://key@host
    .replace(/(:\/\/)[^\s/@"']{1,512}@/g, `$1${REDACTED}@`)
    .replace(/\?[^\s"'`<>)=]{1,128}=[^\s"'`<>)]*/g, `?${REDACTED}`)
    .replace(NAMED_SECRET, `$1${REDACTED}`)
    .replace(/[A-Z0-9._%+-]{1,64}@[A-Z0-9.-]{1,255}\.[A-Z]{2,24}/gi, "[email]")
    .replace(/\+\d[\d ().-]{6,18}\d/g, "[phone]")
    .replace(/(?<![\w-])\(?\d{3}\)?[-. ]\d{3}[-. ]\d{4}(?![\w-])/g, "[phone]")
  return redactLongTokens(cleaned)
}

/**
 * A copy that is safe to log, and always safe to pass to `JSON.stringify`.
 * Never throws: it runs while an error is being handled, where a second error
 * would hide the first.
 */
export function scrub(value: unknown, field = ""): unknown {
  try {
    return scrubValue(value, field, 0, new WeakSet())
  } catch {
    // A getter or proxy on somebody else's object threw.
    return "[unreadable]"
  }
}

function scrubValue(value: unknown, field: string, depth: number, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined) return value
  // Numbers and switches are never the secret: `maxTokens: 800` must survive.
  if (typeof value === "number" || typeof value === "boolean") return value
  if (isPrivateField(field)) return REDACTED
  if (typeof value === "string") return scrubText(value)
  if (typeof value === "bigint") return value.toString()
  if (typeof value !== "object") return `[${typeof value}]`
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString()
  if (value instanceof Error) return describeError(value)[0]
  if (seen.has(value)) return "[circular]"
  if (depth >= MAX_DEPTH) return "[too deep]"
  seen.add(value)
  if (Array.isArray(value)) {
    return value.slice(0, MAX_ITEMS).map((item) => scrubValue(item, "", depth + 1, seen))
  }
  return Object.fromEntries(
    Object.entries(value)
      .slice(0, MAX_ITEMS)
      .map(([name, item]) => [name, scrubValue(item, name, depth + 1, seen)]),
  )
}

export type ErrorDetails = {
  type: string
  message: string
  code?: string
  /** Call frames only, without the message line engines put in front. */
  frames?: string
}

/** How many wrapped errors to follow. Deeper chains are usually loops. */
const MAX_CAUSES = 4

/**
 * An error and what caused it, outermost first, scrubbed. The cause matters:
 * Drizzle's own message only says "Failed query", and the reason (a timeout,
 * a constraint) is on the error it wraps.
 */
export function describeError(error: unknown): ErrorDetails[] {
  const chain: ErrorDetails[] = []
  let current: unknown = error
  while (chain.length < MAX_CAUSES) {
    if (!(current instanceof Error)) {
      if (chain.length === 0) chain.push({ type: "NonError", message: describeThrown(current) })
      break
    }
    chain.push(describeOne(current))
    // A connection tried over IPv4 and IPv6 fails as an AggregateError with
    // no message of its own.
    const next: unknown =
      current.cause ?? (current instanceof AggregateError ? current.errors[0] : undefined)
    if (!(next instanceof Error)) break
    current = next
  }
  return chain
}

/** `at fn (file:1:2)` in Chrome and on the server, `fn@file:1:2` in Firefox and Safari. */
const FIRST_FRAME = /^[ \t]*at |^[^\n@]{0,200}@[a-z][a-z+.-]{0,30}:\/\//m

function describeOne(error: Error): ErrorDetails {
  const { code } = error as { code?: unknown }
  const stack = typeof error.stack === "string" ? error.stack : ""
  // The engine copies the message into the stack. Cut it out by position:
  // the message may itself contain text that looks like a stack frame.
  const at = error.message ? stack.indexOf(error.message) : -1
  const frames = at >= 0 ? stack.slice(at + error.message.length) : stack
  const firstFrame = frames.search(FIRST_FRAME)
  // Many libraries, Drizzle among them, name the class but not the error.
  const type = error.name === "Error" ? error.constructor?.name : error.name
  return {
    type: scrubText(type || "Error", 100),
    message: scrubText(error.message),
    ...(typeof code === "string" || typeof code === "number"
      ? { code: scrubText(String(code), 100) }
      : {}),
    ...(firstFrame >= 0 ? { frames: scrubText(frames.slice(firstFrame).trim(), MAX_STACK) } : {}),
  }
}

/** `throw "text"` and `throw { … }` are legal, so describe those as well. */
function describeThrown(value: unknown): string {
  if (typeof value === "string") return scrubText(value)
  try {
    return scrubText(JSON.stringify(scrub(value)) ?? String(value))
  } catch {
    return `[${typeof value}]`
  }
}
