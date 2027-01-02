/**
 * The CRM as an MCP server: tools, permissions, limits and protocol, without a
 * database and without a web framework. See README.md.
 */
export { type McpSession, type McpSessionResolver } from "./auth"
export { handleMcpRequest, mcpErrorResponse, type McpHttpOptions } from "./http"
export type {
  McpAuditInput,
  McpCallBudget,
  McpGovernancePort,
  McpReportsPort,
  McpRuntime,
  McpSearchPort,
} from "./runtime"
export { createMcpServer, type McpFault, type McpServerDeps } from "./server"
export { createMcpToolset, type McpToolDefinition, type McpToolset } from "./tools"
