/**
 * The two ways system email fails. Messages are safe to log: they never
 * carry the recipient, the subject or the body, because the body is where
 * sign-in links are.
 */

/** No transport is configured, so nothing can be sent. Trying again changes nothing. */
export class MailNotConfiguredError extends Error {
  readonly code = "MAIL_NOT_CONFIGURED"

  constructor() {
    super("Email is not set up on this server")
    this.name = "MailNotConfiguredError"
  }
}

/** The transport did not take the email. `retryable` is whether the same email may pass later. */
export class MailSendError extends Error {
  readonly code = "MAIL_SEND_FAILED"
  readonly retryable: boolean
  /** How long to wait before trying again, when the mail service said so. */
  readonly retryAfterSeconds: number | null

  constructor(
    message: string,
    options: { retryable: boolean; retryAfterSeconds?: number | null; cause?: unknown },
  ) {
    super(message, { cause: options.cause })
    this.name = "MailSendError"
    this.retryable = options.retryable
    this.retryAfterSeconds = options.retryAfterSeconds ?? null
  }
}
