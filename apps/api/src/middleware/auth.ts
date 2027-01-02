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
import { findWorkspaceRecordVisibility } from "@unsealed-crm/database/src/schema/auth"
import { getMailer } from "@unsealed-crm/mailer"
import { captureException } from "@unsealed-crm/observability"
import { errorEnvelope } from "@unsealed-crm/validation"
import { getEnv } from "../env"
import { createAuthStore } from "../lib/auth-store"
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
        session = await resolveSession(store ?? createAuthStore(getDb()), credential.token)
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

function signInFirst(c: Context<AppEnv>) {
  return c.json(errorEnvelope("UNAUTHORIZED", "Authentication required", c.get("requestId")), 401)
}

/** The workspace the page in the browser was loaded for. Optional. */
export const WORKSPACE_HEADER = "x-workspace-id"

/**
 * Guard for everything inside a workspace.
 *
 *  - 401 without a session.
 *  - 403 NO_WORKSPACE for somebody who is signed in but in no workspace (any
 *    more). Not a 401: signing in again would not help them.
 *  - 409 WORKSPACE_CHANGED when the page was loaded for another workspace. All
 *    tabs share one session, so after switching in one tab, a form still open
 *    in another would otherwise be saved into the wrong workspace.
 */
export function requireSession() {
  return createMiddleware<AppEnv>(async (c, next) => {
    const session = c.get("session")
    if (!session) return signInFirst(c)
    if (!session.workspaceId) {
      return c.json(
        errorEnvelope("NO_WORKSPACE", "You are not in a workspace.", c.get("requestId")),
        403,
      )
    }
    const expected = c.req.header(WORKSPACE_HEADER)
    if (expected && session.via !== "api_key" && expected !== session.workspaceId) {
      return c.json(
        errorEnvelope(
          "WORKSPACE_CHANGED",
          "You switched to another workspace. Reload this page to continue.",
          c.get("requestId"),
        ),
        409,
      )
    }
    await next()
  })
}

/**
 * Guard for somebody's own account: signed in, in a workspace or not, and
 * never with an API key.
 */
export function requireAccount() {
  return createMiddleware<AppEnv>(async (c, next) => {
    if (!c.get("session")) return signInFirst(c)
    return denyApiKeys()(c, next)
  })
}

/**
 * Guard for what reaches people outside the workspace, and for what would
 * outlast the account's password: 403 until the caller has confirmed their own
 * address. Otherwise anybody could sign up with a made up one and write to
 * strangers from our servers, or with somebody else's and leave a way in.
 *
 * Nobody is asked to confirm when mail is not set up: the link could not be
 * sent. Reading stays open.
 */
export function requireConfirmedEmail(mailDelivers = () => getMailer().delivers) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const unconfirmed = c.get("session")?.user.emailVerified === false
    if (unconfirmed && c.req.method !== "GET" && mailDelivers()) {
      return c.json(
        errorEnvelope(
          "EMAIL_NOT_VERIFIED",
          "Confirm your email address first. Open the link we sent you, or ask for a new one on your account page.",
          c.get("requestId"),
        ),
        403,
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
