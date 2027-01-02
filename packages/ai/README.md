# `@unsealed-crm/ai`

The AI service boundary: the **`AiProvider` port** every AI feature in
Unsealed CRM is written against, plus its message, tool, usage and error types.

```ts
import type { AiProvider } from "@unsealed-crm/ai"

const completion = await provider.complete([{ role: "user", content: "hi" }])
completion.text //=> string
completion.model //=> which model answered (attribution)
completion.usage //=> { promptTokens, completionTokens, totalTokens }
completion.latencyMs //=> for ai_runs.latency_ms
```

## The contract

```ts
type AiProvider = {
  readonly id: string
  readonly defaultModel: string
  complete(messages: readonly AiMessage[], opts?: AiCompleteOptions): Promise<AiCompletion>
  completeWithTools(
    messages: readonly AiMessage[],
    tools: readonly AiToolDefinition[],
    opts?: AiCompleteOptions,
  ): Promise<AiCompletion>
}
```

Rules baked into the shape:

- **Usage is never optional.** Every call reports tokens and latency, so
  every call is recordable in `ai_runs` with a cost.
- **Attribution travels with the answer.** `model` and `providerId` come
  back on the completion, not just from config.
- **Tools are described, never executed, here.** `completeWithTools`
  returns the calls the model _wants_; running them under the caller's
  permissions is the assistant service's job. A provider never touches CRM
  data.
- **An error message never names the provider.** `AiProviderError` picks its
  plain `message` from its code. What really happened travels separately in
  `detail`, redacted, for the server log and system admins only.
- **Reasoning is replayed, never kept.** Some models return their reasoning
  apart from the answer and refuse the next step of a tool loop unless it
  comes back. Copy `completion.reasoningContent` onto the assistant message
  you replay within the same run. Do not store, log or show it.
- **Streaming is a P1 extension** of this same type (`streamComplete`),
  not a second port.

## Where the implementations live

`packages/crm/src/ai-assistant/providers/`, because they share the
integrations module's redaction helper and this package has no dependencies:

- `createOpenAiCompatibleAiProvider` — `POST {baseUrl}/chat/completions`
  with `fetch`, always sending `AI_USER_AGENT` (gateways reject
  unrecognised clients), a per-attempt timeout and one bounded retry.
- `createStubAiProvider` — deterministic echo/scripted provider. **Every
  test uses this; no test touches the network.**

## Consumers

The Ask-Your-CRM assistant (`@unsealed-crm/crm/src/ai-assistant`), and later AI
fields, agents, conversation intelligence and MCP tools. All of them
receive a provider by injection: none of them reads `AI_API_KEY`, and none
of them calls `fetch` itself.
