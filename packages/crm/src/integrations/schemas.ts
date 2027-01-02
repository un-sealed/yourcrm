import { z } from "zod"
import { paginationQuerySchema } from "@unsealed-crm/validation"

/**
 * Integrations zod schemas. Services validate inputs with these; API routes
 * reuse them at the HTTP boundary via `@hono/zod-validator`.
 *
 * SECRETS: `apiKey` / `webhookSecret` appear only in REQUEST schemas. No
 * response schema in this file has a field that can hold a secret — the
 * strongest form of "never return credentials" is having nowhere to put one.
 */

const providerIdSchema = z
  .string()
  .trim()
  .regex(/^[a-z0-9][a-z0-9_-]{1,62}$/, "providerId must be lower-kebab/snake case")

export const integrationConnectionStatusSchema = z.enum(["connected", "disconnected", "error"])

export const integrationCredentialKindSchema = z.enum(["api_key", "webhook_secret", "oauth_tokens"])

export const integrationConnectionQuerySchema = paginationQuerySchema.extend({
  providerId: providerIdSchema.optional(),
  status: integrationConnectionStatusSchema.optional(),
})

export type IntegrationConnectionQuery = z.infer<typeof integrationConnectionQuerySchema>

/**
 * Connect an API-key integration.
 *
 * `webhookSecret` is the secret the PROVIDER issued (Meta app secret, Stripe
 * `whsec_…`, an n8n shared secret): the admin pastes it here and inbound
 * deliveries are verified against it. The framework never generates one,
 * because it could never show it to anyone afterwards — credentials are
 * write-only by contract.
 */
export const connectIntegrationSchema = z.object({
  providerId: providerIdSchema,
  displayName: z.string().trim().min(1).max(255),
  /** Non-secret provider settings; re-validated by the provider's schema. */
  config: z.record(z.string(), z.unknown()).default({}),
  /** An API key, token or password. Only the provider knows what a good one looks like. */
  apiKey: z.string().min(1).max(4096),
  webhookSecret: z.string().min(16).max(512).optional(),
  scopes: z.array(z.string().trim().min(1).max(128)).max(50).default([]),
})

export type ConnectIntegrationInput = z.infer<typeof connectIntegrationSchema>

export const updateIntegrationConnectionSchema = z
  .object({
    displayName: z.string().trim().min(1).max(255),
    config: z.record(z.string(), z.unknown()),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, { message: "patch must not be empty" })

export type UpdateIntegrationConnectionInput = z.infer<typeof updateIntegrationConnectionSchema>

/**
 * Reconnect / rotate: replace one or both secrets. `config` goes with a new
 * `apiKey` for settings that belong together with it, such as another mail
 * server and its password; both are verified as a pair.
 */
export const rotateIntegrationCredentialsSchema = z
  .object({
    apiKey: z.string().min(1).max(4096),
    webhookSecret: z.string().min(16).max(512),
    config: z.record(z.string(), z.unknown()),
  })
  .partial()
  .refine((value) => value.apiKey !== undefined || value.webhookSecret !== undefined, {
    message: "provide apiKey, webhookSecret or both",
  })
  .refine((value) => value.config === undefined || value.apiKey !== undefined, {
    message: "config needs the apiKey it belongs to",
    path: ["apiKey"],
  })

export type RotateIntegrationCredentialsInput = z.infer<typeof rotateIntegrationCredentialsSchema>

/* ------------------------------ responses ----------------------------- */

export const integrationConnectionSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  providerId: z.string(),
  displayName: z.string(),
  status: z.string(),
  authKind: z.string(),
  externalAccountId: z.string().nullable().optional(),
  config: z.record(z.string(), z.unknown()).nullable().optional(),
  connectedAt: z.unknown(),
  disconnectedAt: z.unknown(),
  lastHealthCheckAt: z.unknown(),
  lastHealthStatus: z.string().nullable().optional(),
  lastError: z.string().nullable().optional(),
  lastErrorAt: z.unknown(),
  createdAt: z.unknown(),
  updatedAt: z.unknown(),
})

export type IntegrationConnectionDto = z.infer<typeof integrationConnectionSchema>

/** Credential METADATA only: masked hint, scopes, dates. Never a secret. */
export const integrationCredentialMetadataSchema = z.object({
  id: z.string(),
  connectionId: z.string(),
  kind: z.string(),
  hint: z.string().nullable(),
  scopes: z.array(z.string()).default([]),
  expiresAt: z.unknown(),
  lastUsedAt: z.unknown(),
  createdAt: z.unknown(),
  updatedAt: z.unknown(),
})

export type IntegrationCredentialMetadataDto = z.infer<typeof integrationCredentialMetadataSchema>

/** One setting of a provider, for drawing a form. See `IntegrationConfigField`. */
export const integrationConfigFieldSchema = z.object({
  name: z.string(),
  label: z.string(),
  kind: z.enum(["text", "email", "number", "select", "list"]),
  required: z.boolean(),
  help: z.string().optional(),
  placeholder: z.string().optional(),
  defaultValue: z.union([z.string(), z.number()]).optional(),
  options: z.array(z.object({ value: z.string(), label: z.string() })).optional(),
  /** Changing it needs the secret again: send it with `apiKey` to `/credentials`. */
  bindsSecret: z.boolean().optional(),
})

export const integrationProviderSummarySchema = z.object({
  id: z.string(),
  displayName: z.string(),
  description: z.string().nullable().optional(),
  category: z.string(),
  capabilities: z.array(z.string()),
  authKind: z.string(),
  secretLabel: z.string().nullable().optional(),
  secretHelp: z.string().nullable().optional(),
  /** The provider's settings in display order. Empty when it has none or describes none. */
  configFields: z.array(integrationConfigFieldSchema),
  /** Development only: nothing it sends is delivered. Mark it as simulated. */
  simulated: z.boolean(),
  docsUrl: z.string().nullable().optional(),
  supportsWebhooks: z.boolean(),
  /** How to set the webhook up at the provider. */
  webhookHelp: z.string().nullable().optional(),
  /** Live connections in this workspace for this provider. */
  /** Connections that work right now. */
  connectionCount: z.number().int().nonnegative(),
})

export type IntegrationProviderSummaryDto = z.infer<typeof integrationProviderSummarySchema>

export const integrationChannelStateSchema = z.object({
  /** Whether people can send or call right now. */
  available: z.boolean(),
  status: z.enum(["ready", "not_connected", "connection_error", "not_offered"]),
  /** One plain sentence for everybody. Null when available. */
  reason: z.string().nullable(),
  /** Development only: what is sent is never delivered. */
  simulated: z.boolean(),
  /** An admin can connect a provider for it. */
  connectable: z.boolean(),
})

export const integrationChannelsSchema = z.object({
  email: integrationChannelStateSchema,
  calling: integrationChannelStateSchema,
  whatsapp: integrationChannelStateSchema,
})

export const integrationWebhookEventSchema = z.object({
  id: z.string(),
  connectionId: z.string(),
  providerId: z.string(),
  providerEventId: z.string(),
  eventType: z.string().nullable().optional(),
  status: z.string(),
  error: z.string().nullable().optional(),
  receivedAt: z.unknown(),
  processedAt: z.unknown(),
})

export type IntegrationWebhookEventDto = z.infer<typeof integrationWebhookEventSchema>
