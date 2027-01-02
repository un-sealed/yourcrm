import {
  loadEnv,
  mailEnvProblems,
  parseMailbox,
  selectMailTransport,
  type Mailbox,
  type MailEnv,
} from "@unsealed-crm/config"
import { createConsoleTransport } from "./transports/console"
import { createDisabledTransport } from "./transports/disabled"
import { createResendTransport } from "./transports/resend"
import { createSmtpTransport, smtpSecurityOf } from "./transports/smtp"
import type { Mailer, MailTransport } from "./types"

/** What a local mail catcher sees when development leaves EMAIL_FROM out. */
const DEVELOPMENT_SENDER: Mailbox = { address: "crm@unsealed.localhost", name: "Unsealed CRM" }

/**
 * Build the transport the environment asks for: MAIL_TRANSPORT, else Resend
 * with a key, else SMTP with a host, else `console` in development and
 * `disabled` in production. Throws when the chosen one cannot work;
 * `loadEnv()` reports the same problems at startup.
 */
export function createMailTransport(env: MailEnv): MailTransport {
  const problems = mailEnvProblems(env)
  if (problems.length > 0) throw new Error(`Mail is not set up correctly:\n${problems.join("\n")}`)
  const from = (env.EMAIL_FROM ? parseMailbox(env.EMAIL_FROM) : null) ?? DEVELOPMENT_SENDER

  switch (selectMailTransport(env)) {
    case "resend":
      return createResendTransport({ apiKey: env.RESEND_API_KEY ?? "", from })
    case "smtp": {
      const security = smtpSecurityOf(env)
      return createSmtpTransport({
        host: (env.SMTP_HOST ?? "").replace(/^\[|\]$/g, ""),
        port: env.SMTP_PORT ?? (security === "tls" ? 465 : 587),
        security,
        auth: env.SMTP_USER && env.SMTP_PASS ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : null,
        from,
      })
    }
    case "console":
      return createConsoleTransport({ production: env.NODE_ENV === "production" })
    case "disabled":
      return createDisabledTransport()
  }
}

/** A mailer around any transport. Tests use it with one of their own. */
export function createMailer(transport: MailTransport): Mailer {
  return {
    transport,
    delivers: transport.id === "resend" || transport.id === "smtp",
    send: (email) => transport.send(email),
  }
}

let current: Mailer | null = null

/** The mailer of this process, built from the environment on first use. */
export function getMailer(): Mailer {
  return (current ??= createMailer(createMailTransport(loadEnv())))
}

/** Replace the process-wide mailer in a test. `null` builds it again from the environment. */
export function setMailer(mailer: Mailer | null): void {
  current = mailer
}

/** Let go of open SMTP connections. Call it when the process shuts down. */
export function closeMailer(): void {
  current?.transport.close?.()
  current = null
}
