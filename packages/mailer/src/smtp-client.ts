import { isIP } from "node:net"
import { Readable } from "node:stream"
import nodemailer, { type SendMailOptions } from "nodemailer"
import SMTPConnection from "nodemailer/lib/smtp-connection"
import type { Mailbox } from "@unsealed-crm/config"
import { singleLine } from "./message"

/**
 * A thin layer over nodemailer shared by the system transport and the
 * `smtp` provider a workspace connects. It adds what nodemailer leaves to
 * the caller: a hard deadline for every operation, a login that cannot be
 * skipped by the server, and failures sorted into a handful of kinds.
 */

/**
 * - `tls`: encrypted from the first byte (port 465).
 * - `starttls`: starts in the clear and must switch to TLS before the login
 *   or the message is sent. A server that does not offer it is refused.
 * - `opportunistic`: TLS when offered, without checking the certificate, and
 *   plain text otherwise. Only for a mail catcher or a relay on a private
 *   network: anybody between the two machines can read the mail.
 */
export type SmtpSecurity = "tls" | "starttls" | "opportunistic"

export type SmtpClientOptions = {
  /** Host name, or an address the caller has already resolved and checked. */
  host: string
  port: number
  security: SmtpSecurity
  /** The name the certificate must carry. Needed when `host` is an address. */
  serverName?: string
  /**
   * The name we introduce ourselves with, a domain we send for. Left out, it
   * is the machine's own name, which then shows up in every `Received` header.
   */
  clientName?: string
  auth?: { user: string; pass: string } | null
  /** Keep connections open between messages. Call `close()` when done. */
  pool?: boolean
  /** Extra certificate authority in PEM form, trusted next to the built-in ones. */
  ca?: string
  timeouts?: Partial<SmtpTimeouts>
}

export type SmtpTimeouts = {
  /** DNS, TCP connection, greeting and TLS upgrade together. */
  connectMs: number
  /** Silence in the middle of a conversation. */
  idleMs: number
  /** The whole operation, whatever the server does to drag it out. */
  totalMs: number
}

const DEFAULT_TIMEOUTS: SmtpTimeouts = { connectMs: 15_000, idleMs: 30_000, totalMs: 60_000 }

export type SmtpMessage = {
  from: Mailbox
  to: Mailbox[]
  cc?: Mailbox[]
  bcc?: Mailbox[]
  replyTo?: Mailbox | null
  subject: string
  text: string
  html?: string | null
  /** All Message-IDs are given without angle brackets. */
  messageId: string
  inReplyTo?: string | null
  references?: string[]
  headers?: Readonly<Record<string, string>>
  attachments?: SmtpAttachment[]
}

export type SmtpAttachment = {
  fileName: string
  contentType: string
  content: Uint8Array
  /** Set for an image the HTML shows with `cid:`. */
  contentId?: string | null
}

export type SmtpSendResult = {
  /** Addresses the server refused while it accepted the message for the others. */
  rejected: string[]
}

export type SmtpClient = {
  send(message: SmtpMessage): Promise<SmtpSendResult>
  /** Connect, switch to TLS and log in, without sending anything. */
  verify(): Promise<void>
  close(): void
}

/**
 * - `connect`: no connection (wrong name, closed port, lost network).
 * - `tls`: no safe connection (certificate not trusted, TLS not offered).
 * - `auth`: the login was refused.
 * - `refused`: the server rejected the sender, a recipient or the message.
 * - `invalid`: the message could not be built, nothing was contacted.
 */
export type SmtpFailureKind = "connect" | "timeout" | "tls" | "auth" | "refused" | "invalid"

export class SmtpClientError extends Error {
  readonly kind: SmtpFailureKind
  /** The server's three-digit reply, when it gave one. */
  readonly responseCode: number | null
  /** The server's own words. They can hold an address, so they never go into `message`. */
  readonly detail: string | null
  readonly retryable: boolean
  /**
   * The line went dead after the server may have had the whole message. It
   * may or may not arrive, so a second try could deliver it twice.
   */
  readonly maybeDelivered: boolean

  constructor(input: {
    kind: SmtpFailureKind
    responseCode: number | null
    detail: string | null
    retryable: boolean
    maybeDelivered: boolean
    cause: unknown
  }) {
    super(describeFailure(input.kind, input.responseCode), { cause: input.cause })
    this.name = "SmtpClientError"
    this.kind = input.kind
    this.responseCode = input.responseCode
    this.detail = input.detail
    this.retryable = input.retryable
    this.maybeDelivered = input.maybeDelivered
  }
}

export function createSmtpClient(options: SmtpClientOptions): SmtpClient {
  const timeouts = { ...DEFAULT_TIMEOUTS, ...options.timeouts }
  const connection = {
    host: options.host,
    port: options.port,
    ...(options.clientName ? { name: options.clientName } : {}),
    secure: options.security === "tls",
    requireTLS: options.security === "starttls",
    connectionTimeout: timeouts.connectMs,
    greetingTimeout: timeouts.connectMs,
    dnsTimeout: timeouts.connectMs,
    socketTimeout: timeouts.idleMs,
    tls: {
      minVersion: "TLSv1.2" as const,
      // Opportunistic TLS has no identity to check: the alternative is plain text.
      rejectUnauthorized: options.security !== "opportunistic",
      ...(options.serverName && isIP(options.serverName) === 0
        ? { servername: options.serverName }
        : {}),
      ...(options.ca ? { ca: options.ca } : {}),
    },
  }
  const auth = options.auth ?? null
  const shared = {
    ...connection,
    // Without `forceAuth` nodemailer skips the login when the server does not
    // announce one, and a wrong password would look like a working connection.
    ...(auth ? { auth, forceAuth: true } : {}),
    // Message fields are plain strings here. This makes sure none of them can
    // ever be turned into "read this file" or "fetch this URL".
    disableFileAccess: true,
    disableUrlAccess: true,
  }
  const transporter = options.pool
    ? nodemailer.createTransport({
        ...shared,
        pool: true,
        maxConnections: 5,
        maxMessages: 100,
        // By itself the pool sends a message again after any lost connection,
        // also when the server already had the text. `send` below knows better.
        maxRequeues: 0,
      })
    : nodemailer.createTransport(shared)

  // nodemailer reports every broken connection in the same way, before and
  // after the message. The server asks for the text last, so its first read is
  // the moment from which the message may have been taken.
  transporter.use("stream", (mail, done) => {
    const { onTextRequested } = mail.data as WatchedMail
    const open = mail.message.createReadStream.bind(mail.message)
    mail.message.createReadStream = (streamOptions) => {
      const text = open(streamOptions)
      return Readable.from(
        (async function* () {
          onTextRequested?.()
          yield* text
        })(),
        { objectMode: false },
      )
    }
    done()
  })

  function sendOnce(message: SmtpMessage): Promise<SmtpSendResult> {
    let textRequested = false
    const mail: WatchedMail = {
      onTextRequested: () => {
        textRequested = true
      },
      from: addressOf(message.from),
      to: message.to.map(addressOf),
      cc: message.cc?.map(addressOf),
      bcc: message.bcc?.map(addressOf),
      replyTo: message.replyTo ? addressOf(message.replyTo) : undefined,
      subject: message.subject,
      text: message.text,
      html: message.html ?? undefined,
      messageId: `<${message.messageId}>`,
      inReplyTo: message.inReplyTo ? `<${message.inReplyTo}>` : undefined,
      references: message.references?.map((id) => `<${id}>`),
      headers: { ...message.headers },
      attachments: message.attachments?.map((attachment) => ({
        filename: attachment.fileName,
        contentType: attachment.contentType,
        content: Buffer.from(attachment.content),
        ...(attachment.contentId
          ? { cid: attachment.contentId, contentDisposition: "inline" as const }
          : {}),
      })),
      signal: AbortSignal.timeout(timeouts.totalMs),
    }
    return new Promise((resolve, reject) => {
      // The callback and not the promise: after a refusal nodemailer reads
      // the text to throw it away, and a promise would only settle then.
      transporter.sendMail(mail, (error, info) => {
        if (error) reject(toSmtpClientError(error, textRequested))
        else resolve({ rejected: (info.rejected ?? []).map(String) })
      })
    })
  }

  return {
    async send(message) {
      try {
        return await sendOnce(message)
      } catch (error) {
        // A server may close a kept connection just when it is used again.
        const stale =
          options.pool &&
          error instanceof SmtpClientError &&
          error.kind === "connect" &&
          error.responseCode === null &&
          !error.maybeDelivered
        if (stale) return sendOnce(message)
        throw error
      }
    },

    verify() {
      return new Promise<void>((resolve, reject) => {
        const session = new SMTPConnection(connection)
        let settled = false
        const finish = (error?: unknown) => {
          if (settled) return
          settled = true
          clearTimeout(deadline)
          session.close()
          if (error) reject(toSmtpClientError(error))
          else resolve()
        }
        const deadline = setTimeout(
          () => finish(Object.assign(new Error("Deadline passed"), { code: "ETIMEDOUT" })),
          timeouts.totalMs,
        )
        session.once("error", finish)
        session.once("end", () =>
          finish(Object.assign(new Error("Connection closed"), { code: "ECONNECTION" })),
        )
        session.connect((connectError) => {
          if (connectError || !auth) return finish(connectError)
          session.login({ user: auth.user, pass: auth.pass }, (loginError) => finish(loginError))
        })
      })
    },

    close() {
      transporter.close()
    },
  }
}

type WatchedMail = SendMailOptions & { onTextRequested?: () => void }

function addressOf(mailbox: Mailbox): { name: string; address: string } {
  return { name: singleLine(mailbox.name ?? ""), address: mailbox.address }
}

type NodemailerFailure = Error & {
  code?: string
  originalCode?: string
  command?: string
  responseCode?: number
  response?: string
}

/** Node names its certificate errors this way; Bun uses the same names. */
const CERTIFICATE_ERROR =
  /CERT|SELF_SIGNED|UNABLE_TO_(?:GET|VERIFY|DECRYPT|DECODE)|ERR_TLS|ERR_SSL|HOSTNAME_MISMATCH/

function toSmtpClientError(error: unknown, textRequested = false): SmtpClientError {
  const failure = (error instanceof Error ? error : new Error(String(error))) as NodemailerFailure
  const code = failure.code ?? ""
  const responseCode = typeof failure.responseCode === "number" ? failure.responseCode : null
  const details = `${code} ${failure.originalCode ?? ""}`
  const greeting = /^(?:CONN|EHLO|HELO)/.test(failure.command ?? "")

  const kind = ((): SmtpFailureKind => {
    if (code === "ETLS" || CERTIFICATE_ERROR.test(details)) return "tls"
    if (code === "EAUTH" || code === "ENOAUTH") return "auth"
    if (code === "ETIMEDOUT" || code === "EABORT") return "timeout"
    if (greeting || responseCode === 421) return "connect"
    if (responseCode !== null) return "refused"
    if (code === "EENVELOPE" || code === "EMESSAGE" || code === "ESTREAM") return "invalid"
    return "connect"
  })()

  return new SmtpClientError({
    kind,
    responseCode,
    detail: kind === "refused" && failure.response ? singleLine(failure.response) : null,
    retryable: isRetryable(kind, responseCode),
    // Any reply is an answer, and it was not "accepted".
    maybeDelivered: textRequested && responseCode === null,
    cause: failure,
  })
}

/** A 4xx reply means "not now" (greylisting, a busy server), a 5xx reply means "no". */
function isRetryable(kind: SmtpFailureKind, responseCode: number | null): boolean {
  if (responseCode !== null) return responseCode < 500
  return kind === "connect" || kind === "timeout"
}

function describeFailure(kind: SmtpFailureKind, responseCode: number | null): string {
  const reply = responseCode === null ? "" : ` (reply ${responseCode})`
  switch (kind) {
    case "connect":
      return `Could not connect to the mail server${reply}`
    case "timeout":
      return "The mail server did not answer in time"
    case "tls":
      return `No secure connection to the mail server${reply}`
    case "auth":
      return `The mail server refused the login${reply}`
    case "refused":
      return `The mail server refused the message${reply}`
    case "invalid":
      return "The message could not be sent to a mail server as it is"
  }
}
