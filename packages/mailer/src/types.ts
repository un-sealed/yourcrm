import type { MailTransportId } from "@unsealed-crm/config"

/** One system email to one person. `emailTemplates.*` returns `subject`, `html` and `text`. */
export type SystemEmail = {
  /** Exactly one address, `a@b.example` or `Name <a@b.example>`. */
  to: string
  subject: string
  html: string
  text: string
  /** Where answers go. Without it they go to EMAIL_FROM. */
  replyTo?: string
  /** Short category for the provider's log, such as `password_reset`. */
  tag?: string
  /**
   * Makes a retry safe: Resend drops a second request with the same key for
   * 24 hours. SMTP has no such check, so there the key becomes the
   * Message-ID, which lets mailboxes recognise the copy.
   */
  idempotencyKey?: string
}

export type SendResult = { id: string | null }

export type MailTransport = {
  readonly id: MailTransportId
  send(email: SystemEmail): Promise<SendResult>
  /** Close pooled connections. Only transports that keep some have it. */
  close?(): void
}

export type Mailer = {
  readonly transport: MailTransport
  /**
   * Whether mail really leaves this server (Resend or SMTP). When it does
   * not, offer another way: show the link to copy, skip the confirmation.
   */
  readonly delivers: boolean
  send(email: SystemEmail): Promise<SendResult>
}
