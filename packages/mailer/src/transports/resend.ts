import { createHash, randomUUID } from "node:crypto"
import type { Mailbox } from "@unsealed-crm/config"
import { MailSendError } from "../errors"
import { AUTOMATED_HEADERS, formatMailbox, prepareSystemEmail } from "../message"
import { createResendClient, ResendApiError, type ResendClientOptions } from "../resend-client"
import type { MailTransport } from "../types"

export function createResendTransport(
  options: ResendClientOptions & { from: Mailbox },
): MailTransport {
  const client = createResendClient(options)
  return {
    id: "resend",
    async send(email) {
      const prepared = prepareSystemEmail(email)
      try {
        return await client.sendEmail(
          {
            from: formatMailbox(options.from),
            to: [formatMailbox(prepared.to)],
            replyTo: prepared.replyTo ? formatMailbox(prepared.replyTo) : null,
            subject: prepared.subject,
            html: prepared.html,
            text: prepared.text,
            headers: {
              ...AUTOMATED_HEADERS,
              "X-Entity-Ref-ID": entityReference(prepared.idempotencyKey),
            },
            tags: prepared.tag ? { category: prepared.tag } : {},
          },
          { idempotencyKey: prepared.idempotencyKey },
        )
      } catch (error) {
        if (!(error instanceof ResendApiError)) throw error
        throw new MailSendError(error.message, {
          retryable: error.retryable,
          retryAfterSeconds: error.retryAfterSeconds,
          cause: error,
        })
      }
    },
  }
}

/**
 * Gmail groups emails with the same subject and hides the older text, so a
 * second password reset can look like the first one. A new value here keeps
 * them apart. It follows the idempotency key because Resend refuses a
 * repeated key whose request differs in any way.
 */
function entityReference(idempotencyKey: string | null): string {
  return idempotencyKey
    ? createHash("sha256").update(idempotencyKey).digest("hex").slice(0, 32)
    : randomUUID()
}
