import type { BadgeTone } from "@unsealed-crm/ui"

/**
 * Wire types for `/app/integrations`.
 *
 * Mirrors the API DTOs in `@unsealed-crm/crm/src/integrations/schemas.ts`. Note
 * what is NOT here: there is no field anywhere in this file that can hold a
 * credential. The API returns a masked `hint` and nothing else, and the UI
 * has no way to read a secret back — connect and rotate are write-only.
 */

export type IntegrationConnectionStatus = "connected" | "disconnected" | "error"

/** One setting of a provider, described well enough to draw a form field. */
export type IntegrationConfigField = {
  name: string
  label: string
  kind: "text" | "email" | "number" | "select" | "list"
  required: boolean
  help?: string | null
  placeholder?: string | null
  defaultValue?: string | number | null
  options?: { value: string; label: string }[] | null
  /** The secret is sent to wherever this points, so changing it needs the secret again. */
  bindsSecret?: boolean
}

export type IntegrationProviderSummary = {
  id: string
  displayName: string
  description?: string | null
  category: string
  capabilities: string[]
  authKind: string
  secretLabel?: string | null
  secretHelp?: string | null
  configFields: IntegrationConfigField[]
  /** Development servers only: it delivers nothing. */
  simulated?: boolean
  docsUrl?: string | null
  supportsWebhooks: boolean
  webhookHelp?: string | null
  connectionCount: number
}

export type IntegrationConnection = {
  id: string
  workspaceId: string
  providerId: string
  displayName: string
  status: string
  authKind: string
  /** Settings of the connection. Never holds a secret. */
  config?: Record<string, unknown> | null
  externalAccountId?: string | null
  lastHealthCheckAt?: string | null
  lastHealthStatus?: string | null
  lastError?: string | null
  connectedAt?: string | null
  createdAt?: string | null
  updatedAt?: string | null
}

export type IntegrationCredentialMetadata = {
  id: string
  connectionId: string
  kind: string
  /** Masked display value, e.g. `sk-…4f2a`. Never the secret itself. */
  hint: string | null
  scopes: string[]
}

export type IntegrationWebhookEvent = {
  id: string
  providerEventId: string
  eventType?: string | null
  status: string
  error?: string | null
  receivedAt?: string | null
}

export type IntegrationConnectionDetail = {
  connection: IntegrationConnection
  credentials: IntegrationCredentialMetadata[]
  webhookEvents: IntegrationWebhookEvent[]
  webhookPath: string | null
}

export type IntegrationConnectionListResponse = {
  data: IntegrationConnection[]
  pagination: { nextCursor: string | null; limit: number }
}

/** Status -> badge tone. Never color alone: the label carries the meaning. */
export function statusTone(status: string): BadgeTone {
  if (status === "connected") return "success"
  if (status === "error") return "destructive"
  return "secondary"
}

export function statusLabel(status: string): string {
  if (status === "connected") return "Connected"
  if (status === "error") return "Error"
  if (status === "disconnected") return "Disconnected"
  return status
}

const CAPABILITY_LABELS: Record<string, string> = {
  "email.send": "Send email",
  "email.receive": "Receive email",
  "calling.place": "Place calls",
  "calling.receive": "Receive calls",
  "messaging.send": "Send messages",
  "messaging.receive": "Receive messages",
  "automation.webhook": "Receive events",
}

/** What a provider can do, in words: `email.send` -> "Send email". */
export function capabilityLabel(capability: string): string {
  return CAPABILITY_LABELS[capability] ?? capability.split(".").join(" ")
}

/** How a provider's card describes its connections. Only working ones count as connected. */
export function connectionSummary(connections: readonly IntegrationConnection[]): {
  label: string
  tone: BadgeTone
} {
  const working = connections.filter((connection) => connection.status === "connected").length
  if (working > 0) return { label: `${working} connected`, tone: "success" }
  if (connections.some((connection) => connection.status === "error")) {
    return { label: "Needs attention", tone: "destructive" }
  }
  return { label: "Not connected", tone: "secondary" }
}

/** Connections for a provider, newest first. */
export function connectionsForProvider(
  connections: readonly IntegrationConnection[],
  providerId: string,
): IntegrationConnection[] {
  return connections
    .filter((connection) => connection.providerId === providerId)
    .sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")))
}

/** Group the catalogue by category for the page's section headings. */
export function groupProvidersByCategory(
  providers: readonly IntegrationProviderSummary[],
): { category: string; providers: IntegrationProviderSummary[] }[] {
  const groups = new Map<string, IntegrationProviderSummary[]>()
  for (const provider of providers) {
    const bucket = groups.get(provider.category) ?? []
    bucket.push(provider)
    groups.set(provider.category, bucket)
  }
  return [...groups.entries()]
    .map(([category, list]) => ({
      category,
      providers: [...list].sort((a, b) => a.displayName.localeCompare(b.displayName)),
    }))
    .sort((a, b) => a.category.localeCompare(b.category))
}
