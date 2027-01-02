import { zValidator } from "@hono/zod-validator"
import {
  acceptInvitationSchema,
  AuthError,
  buildSessionCookie,
  changeEmailSchema,
  changePasswordSchema,
  clearSessionCookie,
  confirmTwoStepSchema,
  createAccountService,
  createSecretBox,
  createWorkspaceSchema,
  forgotPasswordSchema,
  linkTokenInputSchema,
  loginSchema,
  loginUser,
  logoutUser,
  passwordAndCodeSchema,
  passwordInputSchema,
  RateLimitedError,
  resetPasswordSchema,
  signInCodeInputSchema,
  signupSchema,
  signupUser,
  SESSION_COOKIE_NAME,
  switchWorkspaceSchema,
  updateAccountSchema,
  type AccountMail,
  type AccountRateLimiters,
  type AccountService,
  type AuthStore,
  type LoginRateLimiters,
  type RateLimiter,
  type Session,
} from "@unsealed-crm/auth"
import { getDb } from "@unsealed-crm/database"
import { captureException } from "@unsealed-crm/observability"
import { errorEnvelope, validationDetails } from "@unsealed-crm/validation"
import { Hono } from "hono"
import type { Context } from "hono"
import { getCookie } from "hono/cookie"
import { createMiddleware } from "hono/factory"
import type { z } from "zod"
import { getEnv } from "../../env"
import type { AppEnv } from "../../hono-env"
import { createAccountMail } from "../../lib/account-mail"
import { createAuthStore } from "../../lib/auth-store"
import { inBackground as runInBackground } from "../../lib/background"
import { rateLimitAddressOf } from "../../lib/client-ip"
import { announceJoined } from "../../lib/member-events"
import {
  createRateLimiter,
  createSharedAccountLimiters,
  createSharedLoginLimiters,
  tooManyRequests,
} from "../../lib/rate-limit"
import { denyApiKeys, requireAccount } from "../../middleware/auth"
import { zodToJsonSchema } from "../../openapi/zod-to-json-schema"
import { endConnections } from "../../realtime/delivery"

/**
 * Accounts (spec 04-authentication, P0): the HTTP layer over
 * `@unsealed-crm/auth`. All rules (hashing, tokens, limits, what a link may do)
 * live in the package; this file binds them to Hono: validate, call the
 * service, set or clear the session cookie, answer in the shared envelope.
 *
 * Tokens out of a link arrive in the request body, never in the address, so
 * they are in no log. Looking at a link is a separate route from using it,
 * because mail scanners open links.
 */

export const basePath = "/auth"

type SignupMode = ReturnType<typeof getEnv>["SIGNUP_MODE"]

export type AuthRouteDeps = {
  store?: AuthStore
  limiters?: LoginRateLimiters
  accountLimiters?: AccountRateLimiters
  signupLimiter?: RateLimiter
  /** Who may sign up. Defaults to SIGNUP_MODE. */
  signupMode?: SignupMode
  mail?: AccountMail
  inBackground?: typeof runInBackground
  onJoined?: typeof announceJoined
  endConnections?: typeof endConnections
}

function requestMetaOf(c: Context<AppEnv>) {
  return {
    ip: rateLimitAddressOf(c),
    userAgent: c.req.header("user-agent") ?? null,
    requestId: c.get("requestId"),
  }
}

/** Secure only in production: the demo/local flow runs over plain http. */
function setSessionCookie(c: Context<AppEnv>, token: string) {
  c.header(
    "set-cookie",
    buildSessionCookie(token, { secure: process.env.NODE_ENV === "production" }),
  )
}

function mapError(c: Context<AppEnv>, err: unknown) {
  if (err instanceof RateLimitedError) return tooManyRequests(c, err.retryAfterMs, err.message)
  if (err instanceof AuthError) {
    // The person is told what they can do about it. This is for whoever runs the installation.
    if (err.cause) captureException(err.cause, { msg: "auth_request_failed", code: err.code })
    return c.json(errorEnvelope(err.code, err.message, c.get("requestId")), err.status)
  }
  throw err
}

const SIGNUP_REFUSALS = {
  invite_only: {
    code: "SIGNUP_INVITE_ONLY",
    message: "You need an invitation to join. Ask someone on your team to invite you.",
  },
  closed: { code: "SIGNUP_CLOSED", message: "New sign-ups are closed." },
}

/** 403 unless anyone may create a workspace. Runs before the form is read. */
function requireOpenSignup(mode: () => SignupMode) {
  return createMiddleware<AppEnv>(async (c, next) => {
    const current = mode()
    if (current !== "open") {
      const { code, message } = SIGNUP_REFUSALS[current]
      return c.json(errorEnvelope(code, message, c.get("requestId")), 403)
    }
    await next()
  })
}

function body<T extends z.ZodType>(schema: T) {
  return zValidator("json", schema, (result, c: Context) => {
    if (result.success) return undefined
    return c.json(
      errorEnvelope(
        "VALIDATION_ERROR",
        "Invalid request body",
        c.get("requestId"),
        validationDetails(result.error),
      ),
      400,
    )
  })
}

export function createRoutes(deps: AuthRouteDeps = {}) {
  const app = new Hono<AppEnv>()
  app.onError((err, c) => mapError(c, err))

  // Lazy default wiring: route construction must never touch the database or
  // the mailer — registry and full-app tests mount every module without them.
  let cachedStore: AuthStore | null = deps.store ?? null
  const store = () => (cachedStore ??= createAuthStore(getDb()))
  // Limiter state must persist across requests, not be rebuilt per-request;
  // building one opens no connection, so it is safe to do here.
  const limiters = deps.limiters ?? createSharedLoginLimiters()
  const accountLimiters = deps.accountLimiters ?? createSharedAccountLimiters()
  const signupLimiter = deps.signupLimiter ?? createRateLimiter("signup")
  const signupMode = () => deps.signupMode ?? getEnv().SIGNUP_MODE
  const mail = deps.mail ?? createAccountMail()
  const inBackground = deps.inBackground ?? runInBackground

  /** In every workspace: a connection stays in the one it was opened in. */
  const onSessionsEnded = async (userId: string) => {
    const end = deps.endConnections ?? endConnections
    const memberships = await store().listMembershipsForUser(userId)
    await Promise.all(memberships.map(({ workspaceId }) => end(workspaceId, userId)))
  }

  let cachedAccount: AccountService | null = null
  const account = () =>
    (cachedAccount ??= createAccountService({
      store: store(),
      mail,
      secrets: createSecretBox(getEnv().ENCRYPTION_KEY),
      limiters: accountLimiters,
      loginLimiters: limiters,
      inBackground,
      onJoined: deps.onJoined ?? announceJoined,
      onSessionsEnded,
    }))

  /** Creating another workspace is signing up once more, without a new person. */
  const mayCreateWorkspace = (session: Session) =>
    signupMode() === "open" || session.user.systemRole === "system_admin"

  /** What the browser gets to know about the session, for login, signup and /me. */
  function sessionPayload(session: Session) {
    return {
      user: session.user,
      workspaceId: session.workspaceId ?? null,
      memberships: session.memberships,
      expiresAt: session.expiresAt ?? null,
      /** Show the reminder. Never true while mail is not set up. */
      needsEmailConfirmation: session.user.emailVerified === false && mail.delivers,
      canCreateWorkspace: mayCreateWorkspace(session),
    }
  }

  /** Behind `requireAccount()`, where there always is one. */
  const sessionOf = (c: Context<AppEnv>) => c.get("session") as Session

  // --- signing in and out ----------------------------------------------------

  /** What the public pages need to know before anybody is signed in. */
  app.get("/options", (c) =>
    c.json({ data: { signupMode: signupMode(), mailDelivers: mail.delivers } }),
  )

  app.post("/login", body(loginSchema), async (c) => {
    const meta = requestMetaOf(c)
    const result = await loginUser(store(), c.req.valid("json"), meta, limiters)
    if (result.status === "code_needed") {
      // No cookie: the password alone opens nothing.
      return c.json({
        data: {
          codeNeeded: true,
          challenge: result.challenge,
          expiresAt: result.expiresAt.toISOString(),
        },
      })
    }
    inBackground("audit:signed_in", () => account().recordSignIn(result.session, meta))
    setSessionCookie(c, result.token)
    return c.json({ data: sessionPayload(result.session) })
  })

  app.post("/login/code", body(signInCodeInputSchema), async (c) => {
    const result = await account().finishSignIn(c.req.valid("json"), requestMetaOf(c))
    setSessionCookie(c, result.token)
    return c.json({ data: sessionPayload(result.session) })
  })

  app.post("/signup", requireOpenSignup(signupMode), body(signupSchema), async (c) => {
    const budget = await signupLimiter.consume(rateLimitAddressOf(c))
    if (!budget.allowed) return tooManyRequests(c, budget.retryAfterMs)
    const meta = requestMetaOf(c)
    const result = await signupUser(store(), c.req.valid("json"), meta)
    account().welcome(result.session)
    inBackground("audit:signed_in", () => account().recordSignIn(result.session, meta))
    setSessionCookie(c, result.token)
    return c.json({ data: sessionPayload(result.session) }, 201)
  })

  app.post("/logout", denyApiKeys(), async (c) => {
    await logoutUser(store(), getCookie(c, SESSION_COOKIE_NAME))
    const session = c.get("session")
    if (session) await onSessionsEnded(session.user.id)
    c.header("set-cookie", clearSessionCookie())
    return c.json({ data: { loggedOut: true } })
  })

  app.get("/me", requireAccount(), (c) => c.json({ data: sessionPayload(sessionOf(c)) }))

  // --- password --------------------------------------------------------------

  app.post("/password/forgot", body(forgotPasswordSchema), async (c) => {
    await account().requestPasswordReset(c.req.valid("json").email, requestMetaOf(c))
    return c.json({ data: { accepted: true } }, 202)
  })

  app.post("/password/check", body(linkTokenInputSchema), async (c) =>
    c.json({
      data: await account().checkPasswordReset(c.req.valid("json").token, requestMetaOf(c)),
    }),
  )

  app.post("/password/reset", body(resetPasswordSchema), async (c) =>
    c.json({ data: await account().resetPassword(c.req.valid("json"), requestMetaOf(c)) }),
  )

  app.post("/password/change", requireAccount(), body(changePasswordSchema), async (c) => {
    await account().changePassword(sessionOf(c), c.req.valid("json"), requestMetaOf(c))
    return c.json({ data: { changed: true } })
  })

  // --- address ---------------------------------------------------------------

  app.post("/email/check", body(linkTokenInputSchema), async (c) =>
    c.json({ data: await account().checkEmailLink(c.req.valid("json").token, requestMetaOf(c)) }),
  )

  app.post("/email/confirm", body(linkTokenInputSchema), async (c) =>
    c.json({ data: await account().confirmEmail(c.req.valid("json").token, requestMetaOf(c)) }),
  )

  app.post("/email/resend", requireAccount(), async (c) =>
    c.json({ data: await account().resendConfirmation(sessionOf(c)) }, 202),
  )

  app.post("/email/change", requireAccount(), body(changeEmailSchema), async (c) =>
    c.json(
      {
        data: await account().requestEmailChange(
          sessionOf(c),
          c.req.valid("json"),
          requestMetaOf(c),
        ),
      },
      202,
    ),
  )

  app.delete("/email/change", requireAccount(), async (c) => {
    await account().cancelEmailChange(sessionOf(c))
    return c.json({ data: { cancelled: true } })
  })

  // --- account page ----------------------------------------------------------

  app.get("/account", requireAccount(), async (c) =>
    c.json({ data: await account().getAccount(sessionOf(c)) }),
  )

  app.patch("/account", requireAccount(), body(updateAccountSchema), async (c) => {
    await account().updateName(sessionOf(c), c.req.valid("json").name)
    return c.json({ data: await account().getAccount(sessionOf(c)) })
  })

  app.get("/sessions", requireAccount(), async (c) =>
    c.json({ data: await account().listSessions(sessionOf(c)) }),
  )

  app.post("/sessions/sign-out-others", requireAccount(), async (c) =>
    c.json({ data: { ended: await account().signOutOthers(sessionOf(c), requestMetaOf(c)) } }),
  )

  app.delete("/sessions/:id", requireAccount(), async (c) => {
    await account().signOutSession(sessionOf(c), c.req.param("id"), requestMetaOf(c))
    return c.json({ data: { ended: 1 } })
  })

  // --- two-step sign-in ------------------------------------------------------

  app.post("/two-step/start", requireAccount(), body(passwordInputSchema), async (c) =>
    c.json({
      data: await account().startTwoStep(sessionOf(c), c.req.valid("json").password),
    }),
  )

  app.post("/two-step/confirm", requireAccount(), body(confirmTwoStepSchema), async (c) =>
    c.json({
      data: await account().confirmTwoStep(
        sessionOf(c),
        c.req.valid("json").code,
        requestMetaOf(c),
      ),
    }),
  )

  app.post("/two-step/turn-off", requireAccount(), body(passwordAndCodeSchema), async (c) => {
    await account().turnOffTwoStep(sessionOf(c), c.req.valid("json"), requestMetaOf(c))
    return c.json({ data: { on: false } })
  })

  app.post("/two-step/recovery-codes", requireAccount(), body(passwordAndCodeSchema), async (c) =>
    c.json({
      data: await account().renewRecoveryCodes(sessionOf(c), c.req.valid("json"), requestMetaOf(c)),
    }),
  )

  // --- workspaces of the person ----------------------------------------------

  app.get("/workspaces", requireAccount(), async (c) =>
    c.json({ data: await account().listWorkspaces(sessionOf(c)) }),
  )

  app.post("/workspaces", requireAccount(), body(createWorkspaceSchema), async (c) => {
    if (!mayCreateWorkspace(sessionOf(c))) {
      return c.json(
        errorEnvelope(
          "WORKSPACE_CREATION_CLOSED",
          "New workspaces cannot be created here. Ask your administrator.",
          c.get("requestId"),
        ),
        403,
      )
    }
    const created = await account().createWorkspace(
      sessionOf(c),
      c.req.valid("json").name,
      requestMetaOf(c),
    )
    return c.json({ data: created }, 201)
  })

  app.post("/workspaces/switch", requireAccount(), body(switchWorkspaceSchema), async (c) => {
    const { workspaceId } = c.req.valid("json")
    await account().switchWorkspace(sessionOf(c), workspaceId)
    return c.json({ data: { workspaceId } })
  })

  // --- invitations, with or without a session --------------------------------

  app.post("/invitations/check", denyApiKeys(), body(linkTokenInputSchema), async (c) =>
    c.json({
      data: await account().checkInvitation(
        c.req.valid("json").token,
        c.get("session"),
        requestMetaOf(c),
      ),
    }),
  )

  app.post("/invitations/accept", denyApiKeys(), body(acceptInvitationSchema), async (c) => {
    const { workspaceId, signedIn } = await account().acceptInvitation(
      c.req.valid("json"),
      c.get("session"),
      requestMetaOf(c),
    )
    if (signedIn) setSessionCookie(c, signedIn.token)
    return c.json({ data: { workspaceId } }, signedIn ? 201 : 200)
  })

  return app
}

function operation(
  method: "get" | "post" | "patch" | "delete",
  operationId: string,
  summary: string,
  schema?: z.ZodType,
) {
  return {
    [method]: {
      summary,
      operationId,
      ...(schema
        ? { requestBody: { content: { "application/json": { schema: zodToJsonSchema(schema) } } } }
        : {}),
    },
  }
}

export const openApiPaths = {
  "/api/v1/auth/options": operation(
    "get",
    "authOptions",
    "Who may sign up, and whether this installation sends email",
  ),
  "/api/v1/auth/login": operation(
    "post",
    "authLogin",
    "Log in with email + password; sets the httpOnly session cookie, or asks for a code",
    loginSchema,
  ),
  "/api/v1/auth/login/code": operation(
    "post",
    "authLoginCode",
    "Finish a two-step sign-in with a code from the app or a recovery code",
    signInCodeInputSchema,
  ),
  "/api/v1/auth/signup": operation(
    "post",
    "authSignup",
    "Create a user + workspace + owner membership, then log in",
    signupSchema,
  ),
  "/api/v1/auth/logout": operation(
    "post",
    "authLogout",
    "Revoke the current session server-side and clear the cookie",
  ),
  "/api/v1/auth/me": operation("get", "authMe", "Current session (requires auth)"),
  "/api/v1/auth/password/forgot": operation(
    "post",
    "authForgotPassword",
    "Mail a reset link; the answer never says whether the address has an account",
    forgotPasswordSchema,
  ),
  "/api/v1/auth/password/check": operation(
    "post",
    "authCheckPasswordLink",
    "Does this reset link still work? Does not use it up",
    linkTokenInputSchema,
  ),
  "/api/v1/auth/password/reset": operation(
    "post",
    "authResetPassword",
    "Set a new password with a reset link; ends every session",
    resetPasswordSchema,
  ),
  "/api/v1/auth/password/change": operation(
    "post",
    "authChangePassword",
    "Change the password; ends every other session",
    changePasswordSchema,
  ),
  "/api/v1/auth/email/check": operation(
    "post",
    "authCheckEmailLink",
    "Does this confirmation link still work? Does not use it up",
    linkTokenInputSchema,
  ),
  "/api/v1/auth/email/confirm": operation(
    "post",
    "authConfirmEmail",
    "Confirm an address, or finish a change of address",
    linkTokenInputSchema,
  ),
  "/api/v1/auth/email/resend": operation(
    "post",
    "authResendConfirmation",
    "Mail the confirmation link again",
  ),
  "/api/v1/auth/email/change": {
    ...operation(
      "post",
      "authChangeEmail",
      "Ask for another address; it counts once confirmed there",
      changeEmailSchema,
    ),
    ...operation("delete", "authCancelEmailChange", "Withdraw a change that is not confirmed yet"),
  },
  "/api/v1/auth/account": {
    ...operation("get", "authGetAccount", "The signed-in person's account"),
    ...operation("patch", "authUpdateAccount", "Change the name", updateAccountSchema),
  },
  "/api/v1/auth/sessions": operation("get", "authListSessions", "Where the person is signed in"),
  "/api/v1/auth/sessions/sign-out-others": operation(
    "post",
    "authSignOutOthers",
    "End every session except this one",
  ),
  "/api/v1/auth/sessions/{id}": operation("delete", "authSignOutSession", "End one session"),
  "/api/v1/auth/two-step/start": operation(
    "post",
    "authStartTwoStep",
    "Get a secret for an authenticator app; counts once confirmed",
    passwordInputSchema,
  ),
  "/api/v1/auth/two-step/confirm": operation(
    "post",
    "authConfirmTwoStep",
    "Turn two-step sign-in on with a first code; answers with the recovery codes",
    confirmTwoStepSchema,
  ),
  "/api/v1/auth/two-step/turn-off": operation(
    "post",
    "authTurnOffTwoStep",
    "Turn two-step sign-in off",
    passwordAndCodeSchema,
  ),
  "/api/v1/auth/two-step/recovery-codes": operation(
    "post",
    "authRenewRecoveryCodes",
    "Replace the recovery codes",
    passwordAndCodeSchema,
  ),
  "/api/v1/auth/workspaces": {
    ...operation("get", "authListWorkspaces", "The workspaces the person is in"),
    ...operation(
      "post",
      "authCreateWorkspace",
      "Create a workspace and continue in it",
      createWorkspaceSchema,
    ),
  },
  "/api/v1/auth/workspaces/switch": operation(
    "post",
    "authSwitchWorkspace",
    "Continue this session in another workspace",
    switchWorkspaceSchema,
  ),
  "/api/v1/auth/invitations/check": operation(
    "post",
    "authCheckInvitation",
    "What an invitation leads to and what the visitor has to do; does not use it up",
    linkTokenInputSchema,
  ),
  "/api/v1/auth/invitations/accept": operation(
    "post",
    "authAcceptInvitation",
    "Join a workspace, with a new account or the one that is signed in",
    acceptInvitationSchema,
  ),
}
