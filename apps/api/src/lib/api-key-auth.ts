import { createMiddleware } from "hono/factory"
import type { RateLimiter, Session, WorkspaceRole } from "@unsealed-crm/auth"
import {
  looksLikePublicApiKey,
  roleExceedsCeiling,
  type ResolvedPublicApiKey,
} from "@unsealed-crm/crm/src/api-webhooks"
import { captureException } from "@unsealed-crm/observability"
import { errorEnvelope } from "@unsealed-crm/validation"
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

/** A person's role in a workspace today, or null when they are not (or no longer) in it. */
export type WorkspaceRoleLookup = (workspaceId: string, userId: string) => Promise<string | null>

/**
 * A key may never do more than the person who made it (spec 32 §8). Creating
 * one checks that once; this checks it on every use, because people change
 * roles and leave.
 *
 * Deactivating somebody, or leaving, revokes their keys for good. This check
 * covers what that cannot: a key whose maker was demoted, and one created in
 * the same moment as its maker was removed. Such a key ends in the same 401
 * as a revoked one.
 */
export function limitToCreator(
  resolve: PublicApiKeyResolver,
  roleOf: WorkspaceRoleLookup,
): PublicApiKeyResolver {
  return async (rawKey) => {
    const key = await resolve(rawKey)
    if (!key?.createdBy) return null
    const ceiling = await roleOf(key.workspaceId, key.createdBy)
    if (ceiling === null) return null
    return roleExceedsCeiling(key.role, ceiling) ? { ...key, role: ceiling } : key
  }
}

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
 * `user.id` is the person who made the key, because `audit_events.actor_id`
 * is a uuid column and a synthetic `apikey:…` string would violate it. The
 * key's own id, also a uuid, stands in when there is no such person;
 * `limitToCreator()` refuses those keys before they get here.
 *
 * NOTE: audit rows store only that id, so a change made with a key reads as
 * if its maker had made it. `via` is what an audit writer would need to
 * tell the two apart.
 */
export function sessionFromPublicApiKey(key: ResolvedPublicApiKey): Session {
  const role = toWorkspaceRole(key.role)
  const actorId = key.createdBy ?? key.id
  return {
    user: {
      id: actorId,
      email: `${key.id}@api-key.invalid`,
      name: `API key: ${key.name}`,
      emailVerified: key.creatorConfirmed,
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

export type ApiKeyCheck =
  | { outcome: "accepted"; key: ResolvedPublicApiKey; session: Session }
  /** Unknown, revoked and expired alike, so a caller learns nothing from the difference. */
  | { outcome: "refused" }
  | { outcome: "limited"; retryAfterMs: number }
  /**
   * The database does not answer. An integration should try again, not
   * conclude that its key was revoked.
   */
  | { outcome: "unavailable" }

/** The one place a presented key becomes a session, for `/api` and for `/mcp`. */
export async function checkApiKey(
  token: string,
  { resolve, limiter, loadRecordVisibility }: PublicApiKeyAuthDeps,
  requestId: string,
): Promise<ApiKeyCheck> {
  const budget = await limiter?.consume(token)
  if (budget && !budget.allowed) return { outcome: "limited", retryAfterMs: budget.retryAfterMs }
  try {
    const key = await resolve(token)
    if (!key) return { outcome: "refused" }
    const recordVisibility = await loadRecordVisibility?.(key.workspaceId)
    return {
      outcome: "accepted",
      key,
      session: { ...sessionFromPublicApiKey(key), recordVisibility },
    }
  } catch (err) {
    captureException(err, { msg: "api_key_lookup_failed", requestId })
    return { outcome: "unavailable" }
  }
}

/**
 * Middleware: authenticate `Authorization: Bearer <api key>` when no
 * session is present yet. A refused key leaves the request without a
 * session, and protected routes answer 401.
 *
 * A key made for an AI assistant stops here with a 403. Behind `/mcp` a
 * person approves every change; one direct write with the same key would make
 * that promise worthless. Only `api` passes, so a kind of key added later
 * stays out until somebody decides otherwise.
 */
export function publicApiKeyAuth(deps: PublicApiKeyAuthDeps) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const token = c.get("session") ? null : bearerTokenFrom(c.req.header("authorization"))
    if (!token || !looksLikePublicApiKey(token)) return next()

    const check = await checkApiKey(token, deps, c.get("requestId"))
    if (check.outcome === "limited") return tooManyRequests(c, check.retryAfterMs)
    if (check.outcome === "unavailable") return serviceUnavailable(c)
    if (check.outcome === "accepted") {
      if (check.key.scope !== "api") {
        return c.json(
          errorEnvelope(
            "API_KEY_NOT_ALLOWED",
            "This key only works for AI assistants. Create a key for the API instead.",
            c.get("requestId"),
          ),
          403,
        )
      }
      c.set("session", check.session)
    }
    await next()
  })
}
