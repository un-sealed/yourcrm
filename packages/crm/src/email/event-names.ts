import { CommunicationEvents } from "@unsealed-crm/events"

/** The email events that are not about a message being sent or received. */
export const EmailEvents = {
  Complained: CommunicationEvents.EmailComplained,
} as const

export type EmailEventName = (typeof EmailEvents)[keyof typeof EmailEvents]
