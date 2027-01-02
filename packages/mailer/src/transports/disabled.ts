import { MailNotConfiguredError } from "../errors"
import type { MailTransport } from "../types"

/** Production without mail settings: every send says so instead of looking sent. */
export function createDisabledTransport(): MailTransport {
  return {
    id: "disabled",
    send: () => Promise.reject(new MailNotConfiguredError()),
  }
}
