import { describe, expect, test } from "bun:test"
import { AiProviderError } from "@unsealed-crm/ai"
import { createAiProvider, type AiRuntimeConfig } from "./ai-runtime"

const config: AiRuntimeConfig = {
  baseUrl: "http://127.0.0.1:9/v1",
  apiKey: null,
  model: "acme-llm-9",
  userAgent: "test",
  timeoutMs: 1_000,
  source: "connection",
  fingerprint: "connection:1:1",
}

describe("createAiProvider", () => {
  test("a connection whose key cannot be opened fails when asked, not when looked at", async () => {
    const provider = createAiProvider(config)
    // Enough for the pages that only read, and for a system admin to see which one it is.
    expect(provider).toMatchObject({ id: "openai-compatible", defaultModel: "acme-llm-9" })
    for (const ask of [
      () => provider.complete([{ role: "user", content: "hi" }]),
      () => provider.completeWithTools([{ role: "user", content: "hi" }], []),
    ]) {
      const error = await ask().then(
        () => null,
        (err: unknown) => err,
      )
      expect(error).toBeInstanceOf(AiProviderError)
      expect(error).toMatchObject({
        code: "AI_PROVIDER_UNAUTHORIZED",
        message: "Wax is unavailable right now. Please try again in a few minutes.",
      })
      expect((error as AiProviderError).detail).toContain("ENCRYPTION_KEY")
    }
  })
})
