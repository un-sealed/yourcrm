import { z } from "zod"

/**
 * AI connection zod schemas. The service validates with these; API routes
 * reuse them at the HTTP boundary.
 *
 * SECRETS: `apiKey` appears only in REQUEST schemas. Responses carry the
 * masked `keyHint` and nothing else derived from the key.
 */

/**
 * Any OpenAI-compatible root, e.g. `https://kiraai.vn/v1`. http is allowed
 * for local Ollama / vLLM; this is an admin-only setting.
 */
const baseUrlSchema = z
  .string()
  .trim()
  .url("Enter a full URL, e.g. https://api.example.com/v1")
  .max(500)
  .refine((value) => /^https?:\/\//i.test(value), "Use an http(s) URL")
  .transform((value) => value.replace(/\/+$/, ""))

const apiKeySchema = z.string().trim().min(8, "That key looks too short").max(4000)

const modelSchema = z.string().trim().min(1, "Pick a model").max(200)

export const createAiConnectionSchema = z.object({
  name: z.string().trim().min(1, "Give it a name").max(120),
  baseUrl: baseUrlSchema,
  apiKey: apiKeySchema,
  model: modelSchema,
  /** Switch the workspace to it right away. */
  activate: z.boolean().optional(),
})
export type CreateAiConnectionRequest = z.infer<typeof createAiConnectionSchema>

export const updateAiConnectionSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    baseUrl: baseUrlSchema.optional(),
    /** Omit to keep the stored key. */
    apiKey: apiKeySchema.optional(),
    model: modelSchema.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, "Nothing to update")
export type UpdateAiConnectionRequest = z.infer<typeof updateAiConnectionSchema>

/** `connectionId: null` switches back to the server's AI_* environment. */
export const activateAiConnectionSchema = z.object({
  connectionId: z.string().uuid().nullable(),
})

/**
 * Probe an endpoint before (or without) saving it: either a saved
 * connection, or a draft base URL + key (+ model for a test call). A draft
 * may name a saved `connectionId` to reuse its stored key while editing.
 */
export const probeAiEndpointSchema = z.union([
  z.object({ connectionId: z.string().uuid(), model: modelSchema.optional() }),
  z.object({
    baseUrl: baseUrlSchema,
    apiKey: apiKeySchema,
    model: modelSchema.optional(),
  }),
])
export type ProbeAiEndpointRequest = z.infer<typeof probeAiEndpointSchema>
