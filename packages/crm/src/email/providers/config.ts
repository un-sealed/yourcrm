import type { IntegrationConfigField } from "@unsealed-crm/integrations"
import { singleLine } from "@unsealed-crm/mailer"
import { z } from "zod"

/** What every email provider asks for, who the email comes from, and shared wording. */

/** The admin reads `problem` whatever is wrong with the address, also when it is missing. */
const mailAddress = (problem: string) =>
  z.string({ message: problem }).trim().toLowerCase().email(problem).max(320, problem)

export const emailSenderConfigShape = {
  fromAddress: mailAddress("Enter the address to send from, such as hello@example.com."),
  fromName: z.string().trim().max(255, "The sender name is too long.").optional(),
  replyToAddress: mailAddress("The address for replies is not an email address.").optional(),
}

export const EMAIL_SENDER_CONFIG_FIELDS: readonly IntegrationConfigField[] = [
  {
    name: "fromAddress",
    label: "Send from",
    kind: "email",
    required: true,
    placeholder: "hello@example.com",
  },
  {
    name: "fromName",
    label: "Sender name",
    kind: "text",
    required: false,
    help: "People see this name next to the address.",
  },
  {
    name: "replyToAddress",
    label: "Replies go to",
    kind: "email",
    required: false,
    help: "Leave it empty to get replies at the address you send from.",
  },
]

/** A form sends an empty field as "". That means "not set", not "invalid". */
export function withoutBlankSettings(config: unknown): unknown {
  if (typeof config !== "object" || config === null) return config
  return Object.fromEntries(
    Object.entries(config).filter(
      ([, value]) => value !== null && !(typeof value === "string" && value.trim() === ""),
    ),
  )
}

/** The part after the `@`. */
export function emailDomainOf(address: string): string {
  return address.slice(address.lastIndexOf("@") + 1).toLowerCase()
}

export const ADMIN_CAN_FIX = "An admin can check it under Integrations."

/** Enough to find the problem, short enough to read next to an email. */
const MAX_QUOTE_LENGTH = 240

/** Their words say what to change ("mailbox full", "message too large"). Ours could not. */
export function refusalInTheirWords(summary: string, detail: string | null | undefined): string {
  const words = singleLine(detail ?? "").slice(0, MAX_QUOTE_LENGTH)
  return words ? `${summary}: “${words}”` : `${summary}.`
}
