/**
 * A failed send, as a provider reports it to the email service.
 *
 * `message` is shown next to the email to the person who wrote it, so it is
 * one plain sentence and never holds a credential. Everything a job needs to
 * decide about a second try is in the fields.
 */
export class EmailTransportError extends Error {
  readonly code = "EMAIL_TRANSPORT_FAILED"
  /** The same email may pass later, without anybody changing anything. */
  readonly retryable: boolean
  readonly retryAfterSeconds: number | null
  /**
   * The provider may have taken the email although this failed: the line went
   * dead before its answer. Another try can deliver it twice, unless the
   * provider recognises it (`EmailTransportPort.idempotentSends`).
   */
  readonly maybeSent: boolean

  constructor(
    message: string,
    options: {
      retryable?: boolean
      retryAfterSeconds?: number | null
      maybeSent?: boolean
      cause?: unknown
    } = {},
  ) {
    super(message, { cause: options.cause })
    this.name = "EmailTransportError"
    this.retryable = options.retryable ?? false
    this.retryAfterSeconds = options.retryAfterSeconds ?? null
    this.maybeSent = options.maybeSent ?? false
  }
}

/** Somebody has to look before the email is sent again. */
export const EMAIL_OUTCOME_UNKNOWN =
  "The connection broke while this email was being sent, so we do not know if it arrived. Check before you send it again."
