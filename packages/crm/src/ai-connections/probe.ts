import { AiProviderError } from "@unsealed-crm/ai"
import { createOpenAiCompatibleAiProvider } from "../ai-assistant/providers/openai-compatible-ai-provider"
import type { AiEndpointProbe, AiModelInfo } from "./types"

type ProbeOptions = {
  /** Same header the provider sends — some gateways gate on it. */
  userAgent: string
  timeoutMs?: number
  fetch?: typeof globalThis.fetch
}

/**
 * A readable, key-free message from whatever an endpoint sent back. Gateways
 * answer `… (404): {"error":{"message":"Model 'x' is not supported"}}`; keep
 * the status and the inner message instead of the raw JSON.
 */
export function friendlyProbeError(message: string, apiKey: string): string {
  const trimmed = apiKey.trim()
  let clean = trimmed.length >= 8 ? message.split(trimmed).join("[redacted]") : message
  const brace = clean.indexOf("{")
  if (brace >= 0) {
    try {
      const body = JSON.parse(clean.slice(brace)) as {
        error?: { message?: unknown } | string
        message?: unknown
      }
      const inner =
        typeof body.error === "string"
          ? body.error
          : typeof body.error?.message === "string"
            ? body.error.message
            : typeof body.message === "string"
              ? body.message
              : null
      if (inner) {
        const status = /\((\d{3})\)|answered (\d{3})/.exec(clean)
        const code = status?.[1] ?? status?.[2]
        clean = code ? `${inner} (HTTP ${code})` : inner
      }
    } catch {
      // Not JSON after all — keep the original text.
    }
  }
  return clean.replace(/\s+/g, " ").slice(0, 300)
}

/**
 * Whether a `/models` entry is free, from whatever the gateway reports:
 * an explicit `is_free` (kiraai), an OpenRouter-style `:free` suffix, or a
 * zero price (OpenRouter `pricing`, Experiential Labs `*_cost_per_million_
 * tokens_usd`). Unknown means not free.
 */
export function isFreeModel(entry: Record<string, unknown>): boolean {
  if (entry["is_free"] === true || entry["free"] === true) return true
  const id = typeof entry["id"] === "string" ? entry["id"] : ""
  if (id.endsWith(":free")) return true
  // Experiential Labs style: flat per-million USD costs.
  const inputCost = entry["input_cost_per_million_tokens_usd"]
  const outputCost = entry["output_cost_per_million_tokens_usd"]
  if (typeof inputCost === "number" && typeof outputCost === "number") {
    return inputCost === 0 && outputCost === 0
  }
  const pricing = entry["pricing"]
  if (typeof pricing === "object" && pricing !== null) {
    const { prompt, completion } = pricing as Record<string, unknown>
    if (prompt !== undefined && completion !== undefined) {
      return Number(prompt) === 0 && Number(completion) === 0
    }
  }
  return false
}

/** Normalise an OpenAI-style `{ data: [...] }` model list. Free models first. */
export function parseModelList(body: unknown): AiModelInfo[] {
  const data =
    typeof body === "object" && body !== null && Array.isArray((body as { data?: unknown }).data)
      ? ((body as { data: unknown[] }).data as unknown[])
      : []
  const models: AiModelInfo[] = []
  for (const raw of data) {
    if (typeof raw !== "object" || raw === null) continue
    const entry = raw as Record<string, unknown>
    if (typeof entry["id"] !== "string" || entry["id"] === "") continue
    if (entry["status"] !== undefined && entry["status"] !== "active") continue
    const type = entry["type"]
    if (typeof type === "string" && type !== "chat") continue
    // Gateways that flag capabilities: skip voice / image / embedding models.
    if (entry["supports_completions"] === false) continue
    models.push({
      id: entry["id"],
      name: typeof entry["name"] === "string" ? entry["name"] : null,
      free: isFreeModel(entry),
    })
  }
  return models.sort((a, b) => Number(b.free) - Number(a.free) || a.id.localeCompare(b.id))
}

/** The production probe: plain OpenAI-compatible HTTP. */
export function createOpenAiCompatibleProbe(options: ProbeOptions): AiEndpointProbe {
  const doFetch = options.fetch ?? globalThis.fetch
  const timeoutMs = options.timeoutMs ?? 20_000

  return {
    async listModels({ baseUrl, apiKey }) {
      let response: Response
      try {
        response = await doFetch(`${baseUrl.replace(/\/+$/, "")}/models`, {
          headers: {
            authorization: `Bearer ${apiKey}`,
            accept: "application/json",
            "user-agent": options.userAgent,
          },
          signal: AbortSignal.timeout(timeoutMs),
        })
      } catch (err) {
        throw new Error(
          friendlyProbeError(`Could not reach the endpoint: ${(err as Error).message}`, apiKey),
        )
      }
      const text = await response.text()
      if (!response.ok) {
        throw new Error(
          friendlyProbeError(`The endpoint answered ${response.status}: ${text}`, apiKey),
        )
      }
      let body: unknown
      try {
        body = JSON.parse(text)
      } catch {
        throw new Error(
          "The endpoint did not return JSON — check the base URL (it usually ends in /v1), or the provider may be blocking server requests.",
        )
      }
      return parseModelList(body)
    },

    async ping({ baseUrl, apiKey, model }) {
      const provider = createOpenAiCompatibleAiProvider({
        baseUrl,
        apiKey,
        model,
        userAgent: options.userAgent,
        timeoutMs,
        maxRetries: 0,
        // Room for reasoning models to think before they answer.
        maxOutputTokens: 256,
      })
      try {
        const result = await provider.complete(
          [{ role: "user", content: "Reply with the single word: OK" }],
          { model },
        )
        return { model: result.model, latencyMs: result.latencyMs, reply: result.text.slice(0, 80) }
      } catch (err) {
        // Only system admins test connections, and they need the real reason.
        const said = err instanceof AiProviderError ? err.detail : null
        throw new Error(friendlyProbeError(said ?? (err as Error).message, apiKey))
      }
    },
  }
}
