import { createHash, randomUUID } from "node:crypto"
import type { Mailbox, MailEnv } from "@unsealed-crm/config"
import { MailSendError } from "../errors"
import { AUTOMATED_HEADERS, domainOf, prepareSystemEmail } from "../message"
import {
  createSmtpClient,
  SmtpClientError,
  type SmtpClientOptions,
  type SmtpSecurity,
} from "../smtp-client"
import type { MailTransport } from "../types"

export function createSmtpTransport(
  options: Omit<SmtpClientOptions, "clientName" | "pool"> & { from: Mailbox },
): MailTransport {
  const { from, ...connection } = options
  const domain = domainOf(from)
  const client = createSmtpClient({ ...connection, clientName: domain, pool: true })
  return {
    id: "smtp",
    async send(email) {
      const prepared = prepareSystemEmail(email)
      const messageId = `${messageToken(prepared.idempotencyKey)}@${domain}`
      try {
        await client.send({
          from,
          to: [prepared.to],
          replyTo: prepared.replyTo,
          subject: prepared.subject,
          html: prepared.html,
          text: prepared.text,
          messageId,
          headers: {
            ...AUTOMATED_HEADERS,
            ...(prepared.tag ? { "X-Unsealed-Category": prepared.tag } : {}),
          },
        })
        return { id: messageId }
      } catch (error) {
        if (!(error instanceof SmtpClientError)) throw error
        throw new MailSendError(error.message, { retryable: error.retryable, cause: error })
      }
    },
    close: () => client.close(),
  }
}

/**
 * How the system transport talks to SMTP_HOST.
 *
 * SMTP_SECURE=false means "TLS when the server has it", which a relay on a
 * private network may need. It never applies to a login in production: a
 * password and every sign-in link would be readable on the way.
 */
export function smtpSecurityOf(env: MailEnv): SmtpSecurity {
  if (env.SMTP_SECURE ?? env.SMTP_PORT === 465) return "tls"
  if (env.NODE_ENV !== "production") return "opportunistic"
  return env.SMTP_SECURE === false && !env.SMTP_USER ? "opportunistic" : "starttls"
}

function messageToken(idempotencyKey: string | null): string {
  return idempotencyKey
    ? createHash("sha256").update(idempotencyKey).digest("hex").slice(0, 32)
    : randomUUID()
}
