/**
 * Email event names that `CommunicationEvents` in `@unsealed-crm/events` does
 * not have yet, declared here once like `integrations/event-names.ts`.
 */
export const EmailEvents = {
  /** The recipient marked an email as spam. Nobody should write to them again. */
  Complained: "email.complained",
} as const

export type EmailEventName = (typeof EmailEvents)[keyof typeof EmailEvents]
