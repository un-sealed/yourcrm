import type { BadgeTone } from "@unsealed-crm/ui"

/**
 * Wire types for `/app/api-webhooks`.
 *
 * Mirrors the API DTOs in `@unsealed-crm/crm/src/api-webhooks/schemas.ts`. Note
 * what is NOT here: no field anywhere in this file can hold a signing
 * secret or a raw API key, EXCEPT the two once-only creation responses
 * (`WebhookSubscriptionCreated`, `PublicApiKeyCreated`). The page shows
 * those values once, in a copy-me panel, and can never fetch them again —
 * because no endpoint returns them again.
 */

export type WebhookSubscription = {
  id: string
  workspaceId: string
  name: string
  description?: string | null
  targetUrl: string
  eventNames: string[]
  active: boolean
  /** Masked, e.g. `whsec_…4f2a`. Never the secret itself. */
  secretHint?: string | null
  secretRotatedAt?: string | null
  consecutiveFailures?: number
  lastDeliveryAt?: string | null
  lastDeliveryStatus?: string | null
  disabledAt?: string | null
  disabledReason?: string | null
  createdAt?: string | null
  updatedAt?: string | null
}

/** Returned by create and rotate ONLY. */
export type WebhookSubscriptionCreated = {
  subscription: WebhookSubscription
  signingSecret: string
}

export type WebhookDeliveryAttempt = {
  attempt: number
  at: string
  /** `interrupted`: our server stopped half way. It is sent again. */
  outcome: "succeeded" | "transient" | "permanent" | "interrupted"
  statusCode: number | null
  durationMs: number
  responseSnippet: string | null
  error: string | null
}

export type WebhookDelivery = {
  id: string
  subscriptionId: string
  eventId: string
  eventName: string
  status: string
  attemptCount: number
  maxAttempts: number
  nextAttemptAt?: string | null
  attempts?: WebhookDeliveryAttempt[]
  lastStatusCode?: number | null
  lastResponseSnippet?: string | null
  lastDurationMs?: number | null
  lastError?: string | null
  deadLetterReason?: string | null
  replayOfId?: string | null
  createdAt?: string | null
}

export type PublicApiKey = {
  id: string
  workspaceId: string
  name: string
  role: string
  /** `api`, or `mcp` for a key that only works for AI assistants. */
  scope: string
  keyPrefix: string
  lastFour: string
  expiresAt?: string | null
  lastUsedAt?: string | null
  revokedAt?: string | null
  /** Whether it works right now, and if not, why. */
  state: "active" | "revoked" | "expired" | "creator_left"
  /** What it may do right now: never more than the person who made it. */
  effectiveRole: string
  createdAt?: string | null
}

/** What the list says about a key, with the reason when it does less than it was made for. */
export function describeApiKey(key: Pick<PublicApiKey, "role" | "state" | "effectiveRole">): {
  label: string
  tone: "info" | "secondary" | "warning"
  reason: string | null
} {
  switch (key.state) {
    case "revoked":
      return { label: "Revoked", tone: "secondary", reason: null }
    case "expired":
      return { label: "Expired", tone: "secondary", reason: "Create a new key to replace it." }
    case "creator_left":
      return {
        label: "Not working",
        tone: "warning",
        reason: "The person who created it is no longer an active member.",
      }
    case "active":
      return {
        label: key.effectiveRole,
        tone: "info",
        reason:
          key.effectiveRole === key.role
            ? null
            : `Created as ${key.role}. The person who created it is ${key.effectiveRole} now, and a key never has more rights.`,
      }
  }
}

/** Returned by create ONLY. */
export type PublicApiKeyCreated = {
  apiKey: PublicApiKey
  key: string
}

export type SubscribableEvent = {
  name: string
  /** What the name means, in plain words. */
  label: string
  domain: string
}

export type Paginated<T> = {
  data: T[]
  pagination: { nextCursor: string | null; limit: number }
}

/* ------------------------------ presentation ----------------------------- */

/** Delivery status -> badge tone. Never colour alone: the label carries it. */
export function deliveryStatusTone(status: string): BadgeTone {
  if (status === "succeeded") return "success"
  if (status === "dead_lettered") return "destructive"
  if (status === "failed") return "warning"
  if (status === "delivering") return "info"
  return "secondary"
}

export function deliveryStatusLabel(status: string): string {
  if (status === "succeeded") return "Delivered"
  if (status === "dead_lettered") return "Dead-lettered"
  if (status === "failed") return "Retrying"
  if (status === "delivering") return "Sending"
  if (status === "pending") return "Queued"
  return status
}

export function subscriptionStatusTone(subscription: WebhookSubscription): BadgeTone {
  if (!subscription.active) return "secondary"
  if ((subscription.consecutiveFailures ?? 0) > 0) return "warning"
  return "success"
}

export function subscriptionStatusLabel(subscription: WebhookSubscription): string {
  if (!subscription.active) return subscription.disabledAt ? "Disabled" : "Paused"
  if ((subscription.consecutiveFailures ?? 0) > 0) {
    return `Failing (${subscription.consecutiveFailures})`
  }
  return "Active"
}

/** Group the event catalogue by domain for the picker's sections. */
export function groupEventsByDomain(
  events: readonly SubscribableEvent[],
): { domain: string; names: string[] }[] {
  const groups = new Map<string, string[]>()
  for (const event of events) {
    const bucket = groups.get(event.domain) ?? []
    bucket.push(event.name)
    groups.set(event.domain, bucket)
  }
  return [...groups.entries()]
    .map(([domain, names]) => ({ domain, names: [...names].sort() }))
    .sort((a, b) => a.domain.localeCompare(b.domain))
}

/** Toggle one event name in a selection, keeping it sorted and unique. */
export function toggleEventName(selected: readonly string[], name: string): string[] {
  const next = new Set(selected)
  if (next.has(name)) next.delete(name)
  else next.add(name)
  return [...next].sort()
}

/** Short, human summary of an attempt row for the delivery log. */
export function describeAttempt(attempt: WebhookDeliveryAttempt): string {
  // It was us who stopped. Whether and how fast their server answered is not known.
  if (attempt.outcome === "interrupted") return `Attempt ${attempt.attempt} · interrupted`
  const code = attempt.statusCode === null ? "no response" : `HTTP ${attempt.statusCode}`
  return `Attempt ${attempt.attempt} · ${code} · ${attempt.durationMs}ms`
}

/** A delivery can only be replayed once it has stopped retrying itself. */
export function canReplay(delivery: WebhookDelivery): boolean {
  return delivery.status === "succeeded" || delivery.status === "dead_lettered"
}

/** What a key is for, as the list of keys says it. */
export function keyUseLabel(key: Pick<PublicApiKey, "scope">): string {
  return key.scope === "mcp" ? "AI assistants only" : "API"
}
