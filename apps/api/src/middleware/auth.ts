import type { Context } from "hono"
import { getCookie } from "hono/cookie"
import { createMiddleware } from "hono/factory"
import type { AppEnv } from "../hono-env"
import {
  devSession,
  resolveSession,
  SESSION_COOKIE_NAME,
  type AuthStore,
  type Session,
  type SessionOrigin,
} from "@unsealed-crm/auth"
import { looksLikePublicApiKey } from "@unsealed-crm/crm/src/api-webhooks"
import { getDb } from "@unsealed-crm/database"
// NOTE (wave-1 integration): `schema/auth.ts` is not yet re-exported from
// `@unsealed-crm/database`'s barrel (owned by the shared-tables agent this wave),
// so the store adapter imports it via subpath. The integrator replaces this
// with a barrel import; the function names are the contract.
import {
  findSessionByTokenHash,
  findUserByEmail,
  findUserById,
  findWorkspaceBySlug,
  findWorkspaceRecordVisibility,
  getCredential,
  insertSession,
  listMembershipsForUser,
  revokeSessionByTokenHash,
  touchLastLogin,
  touchSession,
  type AuthDb,
} from "@unsealed-crm/database/src/schema/auth"
import { captureException } from "@unsealed-crm/observability"
import { errorEnvelope } from "@unsealed-crm/validation"
import { getEnv } from "../env"
import { bearerTokenFrom } from "../lib/bearer"
import { serviceUnavailable } from "./errors"

/**
 * Authentication middleware. Resolves the `unsealed_crm_session` cookie (or
 * the same token as `Authorization: Bearer`) into the stable `Session`
 * contract via `@unsealed-crm/auth` + the drizzle auth store, so
 * `requireSession()` and `/api/v1/me` see the real user.
 *
 * No token, or one that is unknown, expired or revoked, yields a null
 * session and protected routes answer 401. A token that cannot be CHECKED
 * because the database does not answer is a 503: the web app treats 401 as
 * "signed out", and an outage must not throw everybody out.
 *
 * Workspace API keys look different from session tokens and are left to
 * `publicApiKeyAuth()`, which runs next.
 */

function toAuthStore(db: AuthDb): AuthStore {
  return {
    findUserByEmail: async (email) => {
      const row = await findUserByEmail(db, email)
      return row
        ? { id: row.id, email: row.email, name: row.name, systemRole: row.systemRole }
        : null
    },
    findUserById: async (id) => {
      const row = await findUserById(db, id)
      return row
        ? { id: row.id, email: row.email, name: row.name, systemRole: row.systemRole }
        : null
    },
    listMembershipsForUser: async (userId) => {
      const rows = await listMembershipsForUser(db, userId)
      return rows.map((r) => ({
        workspaceId: r.workspaceId,
        userId: r.userId,
        role: r.role ?? "viewer",
      }))
    },
    findWorkspaceBySlug: async (slug) => {
      const row = await findWorkspaceBySlug(db, slug)
      return row ? { id: row.id } : null
    },
    getPasswordHash: async (userId) => {
      const row = await getCredential(db, userId)
      return row ? row.passwordHash : null
    },
    createUserWithWorkspace: () => {
      throw new Error("auth middleware store is read/resolve-only")
    },
    createSession: async (input) => {
      const row = await insertSession(db, input)
      return {
        id: row.id,
        userId: row.userId,
        workspaceId: row.workspaceId,
        tokenHash: row.tokenHash,
        expiresAt: row.expiresAt,
        lastUsedAt: row.lastUsedAt,
        userAgent: row.userAgent,
        revokedAt: row.revokedAt,
      }
    },
    findSessionByTokenHash: async (tokenHash) => {
      const row = await findSessionByTokenHash(db, tokenHash)
      return row
        ? {
            id: row.id,
            userId: row.userId,
            workspaceId: row.workspaceId,
            tokenHash: row.tokenHash,
            expiresAt: row.expiresAt,
            lastUsedAt: row.lastUsedAt,
            userAgent: row.userAgent,
            revokedAt: row.revokedAt,
          }
        : null
    },
    touchSession: async (id) => {
      await touchSession(db, id)
    },
    touchLastLogin: async (userId) => {
      await touchLastLogin(db, userId)
    },
    revokeSessionByTokenHash: async (tokenHash) => {
      await revokeSessionByTokenHash(db, tokenHash)
    },
  }
}

type Credential = { token: string; via: SessionOrigin }

function credentialOf(c: Context<AppEnv>): Credential | null {
  const cookie = getCookie(c, SESSION_COOKIE_NAME)
  if (cookie) return { token: cookie, via: "cookie" }
  const bearer = bearerTokenFrom(c.req.header("authorization"))
  if (bearer && !looksLikePublicApiKey(bearer)) return { token: bearer, via: "bearer" }
  return null
}

/**
 * `x-dev-session: 1` signs the caller in as an owner without a password.
 * Off unless somebody asks for it by name, and never in production, where
 * the process also refuses to start with the switch on.
 */
function isDevSessionAllowed(): boolean {
  const env = getEnv()
  return env.ALLOW_DEV_SESSION && env.NODE_ENV !== "production"
}

export function auth(store?: AuthStore, allowDevSession = isDevSessionAllowed()) {
  return createMiddleware<AppEnv>(async (c, next) => {
    let session: Session | null = null

    const credential = credentialOf(c)
    if (credential) {
      try {
        session = await resolveSession(store ?? toAuthStore(getDb()), credential.token)
        if (session) session = { ...session, via: credential.via }
        // The workspace's record-visibility rule rides on the session so
        // every service context gets it from the server, never the client.
        // Skipped when a test store is injected (no database).
        if (session?.workspaceId && store === undefined) {
          session.recordVisibility = await findWorkspaceRecordVisibility(
            getDb(),
            session.workspaceId,
          )
        }
      } catch (err) {
        captureException(err, { msg: "session_lookup_failed", requestId: c.get("requestId") })
        return serviceUnavailable(c)
      }
    }

    if (!session && allowDevSession && c.req.header("x-dev-session") === "1") {
      session = devSession()
    }

    c.set("session", session)
    await next()
  })
}

/** Guard for protected routes: 401 when no session is present. */
export function requireSession() {
  return createMiddleware<AppEnv>(async (c, next) => {
    const session = c.get("session") as Session | null
    if (!session) {
      return c.json(
        {
          error: {
            code: "UNAUTHORIZED",
            message: "Authentication required",
            requestId: c.get("requestId"),
          },
        },
        401,
      )
    }
    await next()
  })
}

/**
 * Guard for routes only a signed-in person may use: 403 for API keys.
 *
 * A key acts for the person who made it but is not that person. It must not
 * read their private things, and it must not hand out access: somebody who
 * finds a key could otherwise make themselves an admin and stay one after
 * the key is revoked. Put it right after `requireSession()`.
 */
export function denyApiKeys() {
  return createMiddleware<AppEnv>(async (c, next) => {
    if (c.get("session")?.via === "api_key") {
      return c.json(
        errorEnvelope(
          "API_KEY_NOT_ALLOWED",
          "API keys cannot be used for this. Sign in instead.",
          c.get("requestId"),
        ),
        403,
      )
    }
    await next()
  })
}
