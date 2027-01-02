import { prepareSystemEmail } from "../message"
import type { MailTransport } from "../types"

/**
 * Prints mail instead of sending it, so that a password reset can be followed
 * on a laptop with nothing set up. In production it only says that something
 * was not delivered: logs are kept and read by more people than a mailbox, and
 * the text of these emails contains links that sign somebody in.
 */
export function createConsoleTransport(options: {
  production: boolean
  write?: (line: string) => void
}): MailTransport {
  const write = options.write ?? ((line: string) => console.log(line))
  return {
    id: "console",
    send(email) {
      // Same checks as the real transports, so a mistake shows up early.
      const prepared = prepareSystemEmail(email)
      const category = prepared.tag ?? "email"
      if (options.production) {
        const masked = prepared.to.address.replace(/^(.).*@/, "$1***@")
        write(`[mail] NOT DELIVERED, MAIL_TRANSPORT is console: ${category} to ${masked}`)
      } else {
        write(
          [
            `[mail] not delivered, printed instead (${category})`,
            `  To:      ${prepared.to.address}`,
            `  Subject: ${prepared.subject}`,
            ...prepared.text.split("\n").map((line) => `  | ${line}`),
          ].join("\n"),
        )
      }
      return Promise.resolve({ id: null })
    },
  }
}
