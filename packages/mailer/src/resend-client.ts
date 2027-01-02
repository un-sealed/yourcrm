/**
 * The parts of Resend's HTTP API this product uses, shared by the system
 * transport and the `resend` provider a workspace connects.
 *
 * Plain `fetch` instead of their SDK: it is a handful of calls, and the error
 * mapping below (what may be tried again, and when) is the part that matters.
 */

const DEFAULT_BASE_URL = "https://api.resend.com"
/** Resend answers 403 to a request without one. */
const USER_AGENT = "unsealed-crm/1.0"
const DEFAULT_TIMEOUT_MS = 20_000
/** A large file over a slow line. */
const DOWNLOAD_TIMEOUT_MS = 90_000
/** Accounts with more verified domains than this exist only in theory; the bound stops a loop. */
const MAX_DOMAIN_PAGES = 20

export type ResendClientOptions = {
  apiKey: string
  /** Only tests change it. */
  baseUrl?: string
  fetch?: typeof fetch
  timeoutMs?: number
}

export type ResendEmail = {
  from: string
  to: string[]
  cc?: string[]
  bcc?: string[]
  replyTo?: string | null
  subject: string
  html?: string | null
  text: string
  headers?: Readonly<Record<string, string>>
  /** Names and values may only hold ASCII letters, digits, `_` and `-`. */
  tags?: Readonly<Record<string, string>>
  attachments?: ResendAttachment[]
}

export type ResendAttachment = {
  fileName: string
  contentType: string
  content: Uint8Array
  contentId?: string | null
}

export type ResendDomain = {
  name: string
  status: string
  /** Null when Resend did not say. */
  sending: boolean | null
}

/** What `GET /emails/receiving/:id` adds to the webhook, which carries no body and no headers. */
export type ResendReceivedEmail = {
  html: string | null
  text: string | null
  /** Header names in lower case. */
  headers: Record<string, string>
}

/** A file that came with an email, as `GET /emails/receiving/:id/attachments` lists it. */
export type ResendReceivedAttachment = {
  /** The same as in the webhook. */
  id: string
  sizeBytes: number | null
  /** Good for an hour, and only for this file. */
  downloadUrl: string
}

export type ResendClient = {
  sendEmail(
    email: ResendEmail,
    options?: { idempotencyKey?: string | null },
  ): Promise<{ id: string | null }>
  /** Needs a key with full access; a sending-only key fails with kind `restricted`. */
  listDomains(): Promise<ResendDomain[]>
  /** Needs a key with full access. */
  getReceivedEmail(emailId: string): Promise<ResendReceivedEmail>
  /** Needs a key with full access. */
  listReceivedAttachments(emailId: string): Promise<ResendReceivedAttachment[]>
  /** Null when the file is larger than `maxBytes`: then no more than that is read. */
  downloadReceivedAttachment(downloadUrl: string, maxBytes: number): Promise<Uint8Array | null>
}

/**
 * - `key`: the API key is wrong, switched off or suspended.
 * - `restricted`: the key is real but may only send.
 * - `sender`: the domain of the sender is not verified in the account.
 * - `invalid`: Resend does not accept the message as it is.
 * - `rate_limit`: too many requests in a second.
 * - `quota`: the daily or monthly allowance is used up.
 * - `unavailable`: Resend, or the way to it, is down.
 */
export type ResendFailureKind =
  | "key"
  | "restricted"
  | "sender"
  | "invalid"
  | "rate_limit"
  | "quota"
  | "unavailable"

export class ResendApiError extends Error {
  readonly kind: ResendFailureKind
  readonly status: number | null
  /** Resend's name for the error, such as `validation_error`. */
  readonly errorName: string | null
  /** Resend's own words. They can hold an address, so they never go into `message`. */
  readonly detail: string | null
  readonly retryable: boolean
  /** How long to wait before the next try, when Resend said so or the quota tells. */
  readonly retryAfterSeconds: number | null
  /**
   * Resend may have taken the email: its answer got lost, or an earlier try
   * with the same idempotency key is the one it knows. Only the same key
   * with the same email is safe to send again.
   */
  readonly maybeDelivered: boolean

  constructor(input: {
    kind: ResendFailureKind
    status?: number | null
    errorName?: string | null
    detail?: string | null
    retryable: boolean
    retryAfterSeconds?: number | null
    maybeDelivered?: boolean
    cause?: unknown
  }) {
    const facts = [input.status, input.errorName].filter(Boolean).join(" ")
    super(`${FAILURE_WORDS[input.kind]}${facts ? ` (${facts})` : ""}`, { cause: input.cause })
    this.name = "ResendApiError"
    this.kind = input.kind
    this.status = input.status ?? null
    this.errorName = input.errorName ?? null
    this.detail = input.detail ?? null
    this.retryable = input.retryable
    this.retryAfterSeconds = input.retryAfterSeconds ?? null
    this.maybeDelivered = input.maybeDelivered ?? false
  }
}

const FAILURE_WORDS: Record<ResendFailureKind, string> = {
  key: "Resend did not accept the API key",
  restricted: "This Resend API key may only send email",
  sender: "Resend does not allow this sender address",
  invalid: "Resend did not accept the email",
  rate_limit: "Resend is receiving too many requests",
  quota: "The Resend sending limit is used up",
  unavailable: "Resend could not be reached",
}

export function createResendClient(options: ResendClientOptions): ResendClient {
  const baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "")
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const send = options.fetch ?? fetch

  async function request(
    method: "GET" | "POST",
    path: string,
    input: { body?: unknown; idempotencyKey?: string | null } = {},
  ): Promise<unknown> {
    // Checked here because `fetch` quotes a bad header value in its error,
    // and this one is the key.
    if (!/^[\x21-\x7e]+$/.test(options.apiKey)) {
      throw new ResendApiError({ kind: "key", retryable: false })
    }
    let status: number
    let headers: Headers
    let body: string
    try {
      const response = await send(`${baseUrl}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${options.apiKey}`,
          accept: "application/json",
          "user-agent": USER_AGENT,
          ...(input.body === undefined ? {} : { "content-type": "application/json" }),
          ...(input.idempotencyKey ? { "idempotency-key": input.idempotencyKey } : {}),
        },
        body: input.body === undefined ? undefined : JSON.stringify(input.body),
        // The key is in a header, so it must not follow a redirect elsewhere.
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      })
      status = response.status
      headers = response.headers
      body = await response.text()
    } catch (cause) {
      throw new ResendApiError({
        kind: "unavailable",
        retryable: true,
        maybeDelivered: !neverConnected(cause),
        cause,
      })
    }
    const json = parseJson(body)
    if (status >= 200 && status < 300) return json
    throw toResendError(status, headers, json)
  }

  return {
    async sendEmail(email, sendOptions = {}) {
      const answer = await request("POST", "/emails", {
        idempotencyKey: sendOptions.idempotencyKey,
        body: {
          from: email.from,
          to: email.to,
          ...(email.cc?.length ? { cc: email.cc } : {}),
          ...(email.bcc?.length ? { bcc: email.bcc } : {}),
          ...(email.replyTo ? { reply_to: email.replyTo } : {}),
          subject: email.subject,
          ...(email.html ? { html: email.html } : {}),
          text: email.text,
          ...(email.headers && Object.keys(email.headers).length > 0
            ? { headers: email.headers }
            : {}),
          ...(email.tags && Object.keys(email.tags).length > 0
            ? { tags: Object.entries(email.tags).map(([name, value]) => ({ name, value })) }
            : {}),
          ...(email.attachments?.length
            ? {
                attachments: email.attachments.map((attachment) => ({
                  filename: attachment.fileName,
                  content: Buffer.from(attachment.content).toString("base64"),
                  content_type: attachment.contentType,
                  ...(attachment.contentId ? { content_id: attachment.contentId } : {}),
                })),
              }
            : {}),
        },
      })
      // A 2xx without a readable id still means the email was accepted.
      return { id: textField(answer, "id") }
    },

    async listDomains() {
      const domains: ResendDomain[] = []
      let after: string | null = null
      for (let page = 0; page < MAX_DOMAIN_PAGES; page += 1) {
        const query: string = after ? `&after=${encodeURIComponent(after)}` : ""
        const answer = await request("GET", `/domains?limit=100${query}`)
        const rows: unknown[] = arrayField(answer, "data")
        for (const row of rows) {
          const name = textField(row, "name")
          if (!name) continue
          const sending = textField(objectField(row, "capabilities"), "sending")
          domains.push({
            name: name.toLowerCase(),
            status: textField(row, "status") ?? "unknown",
            sending: sending === null ? null : sending === "enabled",
          })
        }
        after = textField(rows.at(-1), "id")
        if (!after || objectField(answer, "has_more") !== true) break
      }
      return domains
    },

    async getReceivedEmail(emailId) {
      // `cid` keeps inline images as references. The default would return
      // them inside the HTML, which makes a photo part of the stored body.
      const answer = await request(
        "GET",
        `/emails/receiving/${encodeURIComponent(emailId)}?html_format=cid`,
      )
      const headers: Record<string, string> = {}
      const raw = objectField(answer, "headers")
      if (typeof raw === "object" && raw !== null) {
        for (const [name, value] of Object.entries(raw)) {
          if (typeof value === "string") headers[name.toLowerCase()] = value
        }
      }
      return { html: textField(answer, "html"), text: textField(answer, "text"), headers }
    },

    async listReceivedAttachments(emailId) {
      // One page: nobody gets an email with more than a hundred files.
      const answer = await request(
        "GET",
        `/emails/receiving/${encodeURIComponent(emailId)}/attachments?limit=100`,
      )
      return arrayField(answer, "data").flatMap((row) => {
        const id = textField(row, "id")
        const downloadUrl = textField(row, "download_url")
        const size = objectField(row, "size")
        return id && downloadUrl
          ? [{ id, downloadUrl, sizeBytes: typeof size === "number" ? size : null }]
          : []
      })
    },

    async downloadReceivedAttachment(downloadUrl, maxBytes) {
      if (!isResendAddress(downloadUrl, baseUrl)) {
        throw new ResendApiError({
          kind: "unavailable",
          detail: "the download link leads to another site",
          retryable: false,
        })
      }
      try {
        // Without the key: the link is enough, and it leads to another host than the API.
        const response = await send(downloadUrl, {
          headers: { "user-agent": USER_AGENT },
          redirect: "error",
          signal: AbortSignal.timeout(Math.max(timeoutMs, DOWNLOAD_TIMEOUT_MS)),
        })
        if (response.ok) return await readUpTo(response, maxBytes)
        await response.body?.cancel()
        throw new ResendApiError({
          kind: "unavailable",
          status: response.status,
          retryable: true,
        })
      } catch (cause) {
        if (cause instanceof ResendApiError) throw cause
        throw new ResendApiError({ kind: "unavailable", retryable: true, cause })
      }
    },
  }
}

/** Resend's own sites. An answer that names any other must not make this server call it. */
function isResendAddress(address: string, baseUrl: string): boolean {
  if (!URL.canParse(address)) return false
  const url = new URL(address)
  if (url.origin === new URL(baseUrl).origin) return true
  return url.protocol === "https:" && /(?:^|\.)resend\.(?:app|com)$/.test(url.hostname)
}

/** The announced size can be missing or wrong, so the bytes are counted as they come. */
async function readUpTo(response: Response, maxBytes: number): Promise<Uint8Array | null> {
  const announced = Number(response.headers.get("content-length") ?? 0)
  if (announced > maxBytes) {
    await response.body?.cancel()
    return null
  }
  const chunks: Uint8Array[] = []
  let size = 0
  const reader = response.body?.getReader()
  while (reader) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

/** What Bun and Node call the failures that happen before a request is sent. */
const NEVER_CONNECTED =
  /^(?:ConnectionRefused|FailedToOpenSocket|ECONNREFUSED|ENOTFOUND|EAI_\w+|ENETUNREACH|EHOSTUNREACH|UND_ERR_CONNECT_TIMEOUT|\w*CERT\w*)$/

function neverConnected(error: unknown): boolean {
  return [objectField(error, "code"), objectField(objectField(error, "cause"), "code")].some(
    (code) => typeof code === "string" && NEVER_CONNECTED.test(code),
  )
}

/** Resend's documented errors, sorted by what the caller can do about them. */
function toResendError(status: number, headers: Headers, json: unknown): ResendApiError {
  const errorName = textField(json, "name")
  const detail = textField(json, "message")
  const facts = { status, errorName, detail }

  if (status === 429) {
    if (errorName === "monthly_quota_exceeded") {
      return new ResendApiError({ ...facts, kind: "quota", retryable: false })
    }
    if (errorName === "daily_quota_exceeded") {
      return new ResendApiError({
        ...facts,
        kind: "quota",
        retryable: true,
        retryAfterSeconds: secondsUntilMidnightUtc(),
      })
    }
    return new ResendApiError({
      ...facts,
      kind: "rate_limit",
      retryable: true,
      retryAfterSeconds: retryAfter(headers) ?? 1,
    })
  }
  if (status >= 500 || status === 408) {
    return new ResendApiError({
      ...facts,
      kind: "unavailable",
      retryable: true,
      retryAfterSeconds: retryAfter(headers),
      // 503 turns the request away at the door. The others can also mean that
      // something broke behind the point where the email was accepted.
      maybeDelivered: status !== 503,
    })
  }
  if (errorName === "concurrent_idempotent_requests" || errorName === "resource_locked") {
    return new ResendApiError({
      ...facts,
      kind: "unavailable",
      retryable: true,
      maybeDelivered: true,
    })
  }
  if (errorName === "invalid_idempotent_request") {
    return new ResendApiError({
      ...facts,
      kind: "invalid",
      retryable: false,
      maybeDelivered: true,
    })
  }
  if (errorName === "restricted_api_key" && status === 401) {
    return new ResendApiError({ ...facts, kind: "restricted", retryable: false })
  }
  // `validation_error` is used for a bad key, a bad sender and a bad field,
  // so the status and the words have to tell them apart.
  const aboutKey = /api key/i.test(detail ?? "")
  if (status === 401 || aboutKey || /api_key|permission/.test(errorName ?? "")) {
    return new ResendApiError({ ...facts, kind: "key", retryable: false })
  }
  return new ResendApiError({
    ...facts,
    kind: status === 403 ? "sender" : "invalid",
    retryable: false,
  })
}

/** The daily allowance starts again at midnight UTC. */
function secondsUntilMidnightUtc(now = new Date()): number {
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)
  return Math.ceil((midnight - now.getTime()) / 1000)
}

function retryAfter(headers: Headers): number | null {
  const seconds = Number(headers.get("retry-after") ?? Number.NaN)
  return Number.isFinite(seconds) && seconds >= 0 ? Math.min(Math.ceil(seconds), 86_400) : null
}

function parseJson(body: string): unknown {
  try {
    return JSON.parse(body) as unknown
  } catch {
    return null
  }
}

function objectField(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)[key]
    : undefined
}

function textField(value: unknown, key: string): string | null {
  const field = objectField(value, key)
  return typeof field === "string" && field !== "" ? field : null
}

function arrayField(value: unknown, key: string): unknown[] {
  const field = objectField(value, key)
  return Array.isArray(field) ? field : []
}
