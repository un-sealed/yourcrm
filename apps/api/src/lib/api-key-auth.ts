import { createMiddleware } from "hono/factory"
import type { RateLimiter, Session, WorkspaceRole } from "@unsealed-crm/auth"
import {
  looksLikePublicApiKey,
  type ResolvedPublicApiKey,
} from "@unsealed-crm/crm/src/api-webhooks"
import { captureException } from "@unsealed-crm/observability"
import type { AppEnv } from "../hono-env"
import { serviceUnavailable } from "../middleware/errors"
import { bearerTokenFrom } from "./bearer"
import { tooManyRequests } from "./rate-limit"

/**
 * Public API-key authentication (spec 32-api-webhooks, P0).
 *
 * `app.ts` mounts `publicApiKeyAuth()` right after `auth()`. The order is
 * also enforced here: a session the cookie path established is never
 * replaced, so sending both cannot change a browser user's role.
 *
 * WHY THE SESSION SHAPE IS UNCHANGED
 * ----------------------------------
 * `requirePermission()` reads the role through `roleInWorkspace(session)`,
 * which reads `session.memberships`. A key therefore becomes a session
 * with exactly one membership — its workspace, at its role — and every
 * existing permission check applies to it unmodified. A `viewer` key is
 * denied a write by the same line of code that denies a viewer's browser
 * session, so there is no second policy to keep in step.
 *
 * `via: "api_key"` is the one difference, and it only ever takes rights
 * away: see `denyApiKeys()`.
 */

export type PublicApiKeyResolver = (rawKey: string) => Promise<ResolvedPublicApiKey | null>

const WORKSPACE_ROLES: readonly WorkspaceRole[] = ["owner", "admin", "member", "viewer"]

/**
 * Narrow the stored role string. An unrecognised value degrades to
 * `viewer` rather than throwing: a row that somehow holds a bad role must
 * fail closed (least privilege), not fail open and not 500 the request.
 */
function toWorkspaceRole(role: string): WorkspaceRole {
  return WORKSPACE_ROLES.includes(role as WorkspaceRole) ? (role as WorkspaceRole) : "viewer"
}

/**
 * Build the session a key acts as.
 *
 * `user.id` is the key's ISSUER when there is one, so audit rows point at
 * a real person (and `audit_events.actor_id` is a uuid column, which a
 * synthetic `apikey:…` string would violate). It falls back to the key's
 * own id — also a uuid — when the issuer is gone. `user.name` says plainly
 * that the actor is a key, so an audit reader is never misled into
 * thinking the human was at a keyboard.
 */
export function sessionFromPublicApiKey(key: ResolvedPublicApiKey): Session {
  const role = toWorkspaceRole(key.role)
  const actorId = key.createdBy ?? key.id
  return {
    user: {
      id: actorId,
      email: `${key.id}@api-key.invalid`,
      name: `API key: ${key.name}`,
    },
    memberships: [{ workspaceId: key.workspaceId, role }],
    workspaceId: key.workspaceId,
    via: "api_key",
    ...(key.expiresAt === null ? {} : { expiresAt: key.expiresAt.toISOString() }),
  }
}

export type PublicApiKeyAuthDeps = {
  resolve: PublicApiKeyResolver
  /** Requests one key may make. Counted before the lookup, which costs a query. */
  limiter?: RateLimiter
  /** The workspace's record-visibility rule, as the cookie path loads it. */
  loadRecordVisibility?: (workspaceId: string) => Promise<Session["recordVisibility"]>
}

/**
 * Middleware: authenticate `Authorization: Bearer <api key>` when no
 * session is present yet.
 *
 * Unknown, revoked and expired keys all end in the same 401, so a caller
 * learns nothing from the difference. A key that cannot be checked because
 * the database does not answer is a 503: an integration should try again,
 * not conclude that its key was revoked.
 */
export function publicApiKeyAuth({ resolve, limiter, loadRecordVisibility }: PublicApiKeyAuthDeps) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const token = c.get("session") ? null : bearerTokenFrom(c.req.header("authorization"))
    if (!token || !looksLikePublicApiKey(token)) return next()

    const budget = await limiter?.consume(token)
    if (budget && !budget.allowed) return tooManyRequests(c, budget.retryAfterMs)

    try {
      const key = await resolve(token)
      if (key) {
        const recordVisibility = await loadRecordVisibility?.(key.workspaceId)
        c.set("session", { ...sessionFromPublicApiKey(key), recordVisibility })
      }
    } catch (err) {
      captureException(err, { msg: "api_key_lookup_failed", requestId: c.get("requestId") })
      return serviceUnavailable(c)
    }
    await next()
  })
}
