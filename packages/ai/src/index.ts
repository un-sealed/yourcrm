/**
 * `@unsealed-crm/ai` — the AI service boundary.
 *
 * WHAT THIS PACKAGE IS
 * --------------------
 * The contract of record for talking to a large language model: the
 * {@link AiProvider} port plus its message, tool, usage and error types.
 * Everything AI-shaped in the product — the Ask-Your-CRM assistant, AI
 * fields, agents, conversation intelligence, MCP tools — is written against
 * this one port and receives a provider by injection.
 *
 * Rules that outlive any single agent:
 * - AI consumes application/domain service interfaces, never raw tables.
 * - AI actions inherit the caller's permissions and are auditable
 *   (`ai.tool_called`, `ai.action_requested`, …), attributable to a model
 *   and a run id.
 * - No provider SDK in domain packages. The only transport is `fetch`
 *   behind this port.
 *
 * WHERE THE IMPLEMENTATIONS ARE
 * -----------------------------
 * The shipping OpenAI-compatible and stub providers live in
 * `packages/crm/src/ai-assistant/providers/` and implement {@link AiProvider}
 * directly. See the header of `./provider.ts`.
 */

export {
  AI_PROVIDER_ERROR_CODES,
  AI_PROVIDER_ERROR_MESSAGES,
  AiProviderError,
  emptyAiUsage,
  sumAiUsage,
  toAssistantTurn,
} from "./provider"
export type {
  AiCompleteOptions,
  AiCompletion,
  AiFinishReason,
  AiMessage,
  AiMessageRole,
  AiProvider,
  AiProviderErrorCode,
  AiProviderErrorOptions,
  AiToolCall,
  AiToolDefinition,
  AiUsage,
} from "./provider"

/**
 * Consumers can assert on it to detect a port revision.
 *
 *  - 1: the placeholder became the real provider contract.
 *  - 2: `AiProviderError` takes `detail` instead of a message, and assistant
 *    turns carry `reasoningContent`.
 */
export const AI_BOUNDARY_VERSION = 2 as const

/** Call context carried into every AI operation. Mirrors `ServiceContext`. */
export type AiContext = {
  workspaceId: string
  actorId: string
  correlationId?: string
}
