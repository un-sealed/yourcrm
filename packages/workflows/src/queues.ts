/**
 * The queues of the background worker.
 *
 * One per kind of work, each with its own workers, so that a slow AI answer
 * never delays an email. The names are what Redis and the metrics show.
 */
export const QueueNames = {
  Events: "unsealed-crm-events",
  Automation: "unsealed-crm-automation",
  Communications: "unsealed-crm-communications",
  Webhooks: "unsealed-crm-webhooks",
  Ai: "unsealed-crm-ai",
  Default: "unsealed-crm-default",
  Maintenance: "unsealed-crm-maintenance",
} as const

export type QueueName = (typeof QueueNames)[keyof typeof QueueNames]

export const ALL_QUEUES: readonly QueueName[] = Object.values(QueueNames)
