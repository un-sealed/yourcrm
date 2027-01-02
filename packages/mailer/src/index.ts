/**
 * `@unsealed-crm/mailer`: system email, sent from the product's own address,
 * and the SMTP and Resend clients behind it. See the README for how to send.
 */
export { closeMailer, createMailer, createMailTransport, getMailer, setMailer } from "./mailer"
export { MailNotConfiguredError, MailSendError } from "./errors"
export type { Mailer, MailTransport, SendResult, SystemEmail } from "./types"

export { createEmailTemplates, emailTemplates } from "./templates"
export type { EmailTemplates } from "./templates"
export type { RenderedEmail } from "./templates/layout"

// The `smtp` and `resend` providers a workspace connects are built on these.
export { parseMailbox } from "@unsealed-crm/config"
export type { Mailbox } from "@unsealed-crm/config"
export { formatMailbox, singleLine } from "./message"
export { createSmtpClient, SmtpClientError } from "./smtp-client"
export type {
  SmtpAttachment,
  SmtpClient,
  SmtpClientOptions,
  SmtpFailureKind,
  SmtpMessage,
  SmtpSecurity,
} from "./smtp-client"
export { createResendClient, ResendApiError } from "./resend-client"
export type {
  ResendClient,
  ResendClientOptions,
  ResendDomain,
  ResendEmail,
  ResendFailureKind,
  ResendReceivedEmail,
} from "./resend-client"
