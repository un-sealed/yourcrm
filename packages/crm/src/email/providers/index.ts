import type { EmailProvider, EmailProviderHandlers } from "../types"
import { createResendEmailProvider, type ResendEmailProviderOptions } from "./resend-email-provider"
import { createSmtpEmailProvider, type SmtpEmailProviderOptions } from "./smtp-email-provider"

export type EmailProvidersOptions = {
  /** Where verified webhooks go: `receiveInboundEmail` and `recordDelivery` of the email service. */
  handlers: EmailProviderHandlers
  /** Default: `isProductionRuntime()`. See `SmtpEmailProviderOptions`. */
  production?: boolean
  smtp?: Omit<SmtpEmailProviderOptions, "production">
  resend?: Omit<ResendEmailProviderOptions, "handlers">
}

/** Every provider that really delivers, ready to register. */
export function createEmailProviders(options: EmailProvidersOptions): EmailProvider[] {
  return [
    createResendEmailProvider({ ...options.resend, handlers: options.handlers }),
    createSmtpEmailProvider({ ...options.smtp, production: options.production }),
  ]
}

export { createResendEmailProvider, RESEND_EMAIL_PROVIDER_ID } from "./resend-email-provider"
export type { ResendEmailProviderOptions } from "./resend-email-provider"
export { createSmtpEmailProvider, SMTP_EMAIL_PROVIDER_ID } from "./smtp-email-provider"
export type { SmtpEmailProviderOptions } from "./smtp-email-provider"
