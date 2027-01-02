import { roleInWorkspace, type Session, type WorkspaceRole } from "@unsealed-crm/auth"
import type { ServiceContext } from "@unsealed-crm/validation"
import { McpCallError } from "./errors"

/**
 * Who is calling (spec 39-mcp §8, `AGENTS.md`: "AI/MCP actions inherit
 * caller permissions").
 *
 * There is no "MCP identity" in this product and there must never be one.
 * The host turns the caller's credential into a real `Session`, the same
 * contract the HTTP layer uses, and every permission decision below is made
 * from that session's workspace, role and visibility rule. Today the
 * credential is a workspace API key (`apps/api/src/routes/mcp.ts`); signing
 * in with OAuth would end in the same type.
 */

/** The caller of a tool, as the toolset sees it. */
export type McpSession = {
  /** Null when nobody could be identified. Such a caller reaches nothing. */
  session: Session | null
  /** Shared by every audit row and event produced by this call. */
  correlationId: string
  /** What the client signed in with: the id of its API key. */
  clientId: string
  /** The name people gave that key, so they recognise it in the audit log. */
  clientName?: string
}

/** How a host tells the server who is calling. Asked once per call. */
export type McpSessionResolver = () => Promise<McpSession> | McpSession

/**
 * The ONE refusal an unauthenticated caller ever sees.
 *
 * Deliberately constant and content-free: it names no tool, no object, no
 * record and no workspace, so probing the server with and without a valid
 * record id produces byte-identical answers. Asserted in `tools.test.ts`.
 */
export const MCP_UNAUTHORIZED_MESSAGE = "authentication required"

export class McpUnauthorizedError extends McpCallError {
  constructor() {
    super("UNAUTHORIZED", MCP_UNAUTHORIZED_MESSAGE)
    this.name = "McpUnauthorizedError"
  }
}

/** The session, or a refusal. Called before anything else on every tool. */
export function requireMcpSession(caller: McpSession): Session {
  const session = caller.session
  // A session without an active workspace is as good as no session: every
  // service context below is workspace-scoped, and an empty workspace id
  // is refused by `checkPermission` anyway. Refuse here, identically, so
  // the two cases are indistinguishable from outside.
  if (!session || !session.workspaceId) throw new McpUnauthorizedError()
  return session
}

/** The caller's role in the active workspace, from the session only. */
export function mcpCallerRole(session: Session): WorkspaceRole | "none" {
  return roleInWorkspace(session)
}

/**
 * The `ServiceContext` every domain service call is made with.
 *
 * This is the whole permission-inheritance mechanism: workspace, actor, role
 * and the workspace's record-visibility rule are read off the session and
 * nothing else. No tool argument can influence any of them, so a client
 * cannot widen its own scope by asking nicely.
 */
export function mcpServiceContext(caller: McpSession, session: Session): ServiceContext {
  return {
    workspaceId: session.workspaceId ?? "",
    actorId: session.user.id,
    role: mcpCallerRole(session),
    // Absent means "own records only", which is the safe reading.
    recordVisibility: session.recordVisibility,
    correlationId: caller.correlationId,
  }
}
