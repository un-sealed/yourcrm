/**
 * System admin → AI shapes and presentation helpers. Pure, so they are unit
 * tested without a browser (`ai-types.test.ts`).
 */

export type AiConnection = {
  id: string
  name: string
  baseUrl: string
  model: string
  /** Masked key, e.g. `kira…c50c`. The API never returns the key itself. */
  keyHint: string
  isActive: boolean
  lastTestedAt: string | null
  lastTestOk: boolean | null
  lastTestMessage: string | null
}

export type AiConnectionsOverview = {
  connections: AiConnection[]
  activeId: string | null
  environment: { configured: boolean; baseUrl: string; model: string | null }
}

export type AiModel = { id: string; name: string | null; free: boolean }

export type AiPing = { model: string; latencyMs: number; reply: string }

/** One-click base URLs for the gateways people actually use. */
export const AI_PRESETS = [
  { label: "Kira AI", baseUrl: "https://kiraai.vn/v1" },
  { label: "Experiential Labs", baseUrl: "https://api.experientiallabs.ai/v1" },
  { label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1" },
  { label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1" },
  { label: "OpenAI", baseUrl: "https://api.openai.com/v1" },
  { label: "Ollama (local)", baseUrl: "http://localhost:11434/v1" },
] as const

/** `https://kiraai.vn/v1` → `kiraai.vn`; falls back to the raw value. */
export function hostOf(baseUrl: string): string {
  try {
    return new URL(baseUrl).host
  } catch {
    return baseUrl
  }
}

/** The preset a base URL belongs to, for a friendlier default name. */
export function presetLabelFor(baseUrl: string): string | null {
  const host = hostOf(baseUrl)
  return AI_PRESETS.find((preset) => hostOf(preset.baseUrl) === host)?.label ?? null
}

export type TestStatus = { tone: "good" | "bad" | "muted"; label: string }

/** "Works · Answered in 2.9s" / "Failed: …" / "Not tested yet". */
export function testStatusOf(
  connection: Pick<AiConnection, "lastTestOk" | "lastTestMessage">,
): TestStatus {
  if (connection.lastTestOk === true) {
    return {
      tone: "good",
      label: `Works${connection.lastTestMessage ? ` · ${connection.lastTestMessage}` : ""}`,
    }
  }
  if (connection.lastTestOk === false) {
    return { tone: "bad", label: `Failed: ${connection.lastTestMessage ?? "unknown error"}` }
  }
  return { tone: "muted", label: "Not tested yet" }
}

/** Combobox options: free models first and labelled, then the rest. */
export function modelOptions(models: AiModel[], freeOnly: boolean) {
  return models
    .filter((model) => !freeOnly || model.free)
    .map((model) => ({
      value: model.id,
      label: model.free ? `${model.id} — free` : model.id,
    }))
}
