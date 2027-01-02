import { describeDevice } from "./device"
import { AuthError } from "./errors"
import { hashPassword, verifyPassword } from "./password"
import { spendAttempt, type AccountRateLimiters, type LoginRateLimiters } from "./rate-limit"
import { generateRecoveryCodes, hashRecoveryCode, parseRecoveryCode } from "./recovery-codes"
import type { SecretBox } from "./secret-box"
import {
  isSessionUsable,
  loginAccountKey,
  randomWorkspaceSlug,
  SESSION_IDLE_MS,
  startProvenSession,
  startSession,
  uniqueWorkspaceSlug,
  type AuthResult,
  type RequestMeta,
} from "./service"
import { isWorkspaceRole, type Session, type WorkspaceRole } from "./session"
import type { AccountTokenRecord, AuthStore, AuthUserRecord, InvitationRecord } from "./store"
import {
  generateSessionToken,
  hashAccountToken,
  hashSessionToken,
  tokenHashesEqual,
  type AccountTokenPurpose,
} from "./tokens"
import { generateTotpSecret, matchTotpStep, otpauthUrl } from "./totp"

/**
 * Everything about an account beyond typing a password (spec 04): links sent
 * by mail, two-step sign-in, sessions, the person's workspaces, and accepting
 * an invitation.
 *
 * RULES THAT HOLD FOR EVERY LINK
 *  - 256 random bits; only a hash is stored, made together with the purpose;
 *  - looking at a link (`check…`) changes nothing, because mail scanners open
 *    links; only the button on the page uses it up;
 *  - it works once, and stops when the address it was sent to changes, when a
 *    newer one is made, or when the password changes.
 *
 * WITHOUT A WORKING MAIL SETUP nothing may depend on a mail arriving:
 * `mail.delivers` is false then, and nobody is asked to confirm an address.
 */

const MINUTES = 60 * 1000
const HOURS = 60 * MINUTES

export const PASSWORD_RESET_TTL_MS = HOURS
export const EMAIL_CONFIRM_TTL_MS = 24 * HOURS

/** Wrong codes one password step survives. */
const CODE_TRIES_PER_SIGN_IN = 5
const TOO_MANY_MAILS = "Too many emails for now. Wait an hour, then try again."

export type AccountMailMessage = { to: string; name: string | null } & (
  | { kind: "confirm_email"; token: string; expiresInMinutes: number }
  | { kind: "confirm_new_email"; token: string; expiresInMinutes: number }
  | { kind: "password_reset"; token: string; expiresInMinutes: number }
  | { kind: "password_changed"; at: Date }
  /** To the old address, before and after the change. */
  | { kind: "email_change_requested"; newEmail: string }
  | { kind: "email_changed"; newEmail: string }
  | { kind: "two_step_on" }
  | { kind: "two_step_off" }
)

export type AccountMail = {
  /** False when mail is not set up, or only printed to a log. */
  readonly delivers: boolean
  send(message: AccountMailMessage): Promise<void>
}

export type AccountServiceDeps = {
  store: AuthStore
  mail: AccountMail
  secrets: SecretBox
  limiters: AccountRateLimiters
  loginLimiters: LoginRateLimiters
  /** Work the answer must not wait for. Reports its own failures. */
  inBackground: (task: string, work: () => Promise<void>) => void
  /** Somebody is in a workspace who was not before. */
  onJoined: (member: JoinedMember) => Promise<void>
  /** Sessions of this person were ended, so what those hold open has to end too. */
  onSessionsEnded: (userId: string) => Promise<void>
  now?: () => number
}

export type JoinedMember = {
  workspaceId: string
  membershipId: string
  userId: string
  correlationId?: string
}

export type SessionView = {
  id: string
  device: string
  createdAt: string
  lastUsedAt: string
  /** The session this request came with. */
  current: boolean
}

export type AccountView = {
  email: string
  name: string | null
  emailVerified: boolean
  /** An address that waits for its owner to confirm it. */
  pendingEmail: string | null
  twoStep: { on: boolean; recoveryCodesLeft: number }
}

export type InvitationView = {
  workspaceName: string
  role: WorkspaceRole
  email: string
  inviterName: string | null
  expiresAt: string
  /** The address the visitor is signed in with. */
  signedInAs: string | null
  /** What the visitor has to do next. */
  next: "create_account" | "sign_in" | "join" | "switch_account" | "open_workspace"
}

const ROLE_RANK: Record<string, number> = { owner: 100, admin: 80, member: 40, viewer: 10 }

function roleOf(role: string): WorkspaceRole {
  return role === "owner" || role === "admin" || role === "member" ? role : "viewer"
}

export function createAccountService(deps: AccountServiceDeps) {
  const { store, mail, limiters } = deps
  const now = deps.now ?? Date.now

  function personIn(session: Session): { userId: string; sessionId: string } {
    if (!session.sessionId) throw new Error("account: needs a stored session")
    return { userId: session.user.id, sessionId: session.sessionId }
  }

  async function userIn(session: Session): Promise<AuthUserRecord> {
    const user = await store.findUserById(session.user.id)
    if (!user) throw new AuthError("INVALID_CREDENTIALS", "Sign in again.", 401)
    return user
  }

  function requireMail(): void {
    if (mail.delivers) return
    throw new AuthError(
      "MAIL_NOT_CONFIGURED",
      "Email is not set up here, so this is not possible yet. Ask your administrator.",
      503,
    )
  }

  /** Send now and say so when it fails: somebody is waiting for this mail. */
  async function sendOrFail(message: AccountMailMessage): Promise<void> {
    try {
      await mail.send(message)
    } catch {
      throw new AuthError(
        "MAIL_SEND_FAILED",
        "We could not send the email. Try again in a moment.",
        502,
      )
    }
  }

  /** News about the account. Never a reason for the change itself to fail. */
  function notify(message: AccountMailMessage): void {
    if (mail.delivers) deps.inBackground(`mail:${message.kind}`, () => mail.send(message))
  }

  async function createLink(
    user: { id: string },
    purpose: AccountTokenPurpose,
    email: string,
    ttl: number,
  ): Promise<{ token: string; expiresInMinutes: number }> {
    const token = generateSessionToken()
    await store.createAccountToken({
      userId: user.id,
      purpose,
      email,
      tokenHash: hashAccountToken(purpose, token),
      expiresAt: new Date(now() + ttl),
    })
    return { token, expiresInMinutes: ttl / MINUTES }
  }

  async function lookUpLink(
    token: string,
    purpose: AccountTokenPurpose,
  ): Promise<AccountTokenRecord | null> {
    const hash = hashAccountToken(purpose, token)
    const row = await store.findAccountToken(hash)
    return row && row.purpose === purpose && tokenHashesEqual(row.tokenHash, hash) ? row : null
  }

  /** The link, or the reason it does not work and what to do about it. */
  function requireOpen(row: AccountTokenRecord | null): AccountTokenRecord {
    if (!row) {
      throw new AuthError(
        "LINK_UNKNOWN",
        "This link is not valid. Open the whole link from the email.",
        404,
      )
    }
    if (row.usedAt) throw linkUsed()
    if (row.replacedAt) {
      throw new AuthError(
        "LINK_REPLACED",
        "This link no longer works. Use the one in the latest email, or ask for a new one.",
        410,
      )
    }
    if (row.expiresAt.getTime() <= now()) {
      throw new AuthError("LINK_EXPIRED", "This link has expired. Ask for a new one.", 410)
    }
    return row
  }

  function linkUsed(): AuthError {
    return new AuthError("LINK_USED", "This link was already used.", 410)
  }

  async function countLink(meta: RequestMeta): Promise<void> {
    await spendAttempt(limiters.linkIp, `ip:${meta.ip ?? "unknown"}`)
  }

  /** The password typed again, before something that could lock the owner out. */
  async function requirePassword(userId: string, password: string): Promise<void> {
    await spendAttempt(limiters.password, userId)
    const stored = await store.getPasswordHash(userId)
    if (!stored || !(await verifyPassword(password, stored))) {
      throw new AuthError("WRONG_PASSWORD", "That is not your current password.", 400)
    }
    await limiters.password.reset(userId)
  }

  // --- password ------------------------------------------------------------

  /**
   * Ask for a reset link. The answer is the same, and takes the same time,
   * whether or not the address has an account: everything that differs happens
   * after the answer.
   */
  async function requestPasswordReset(email: string, meta: RequestMeta = {}): Promise<void> {
    requireMail()
    await spendAttempt(limiters.resetIp, `ip:${meta.ip ?? "unknown"}`, TOO_MANY_MAILS)
    await spendAttempt(limiters.resetEmail, email, TOO_MANY_MAILS)
    deps.inBackground("mail:password_reset", async () => {
      const user = await store.findUserByEmail(email)
      if (!user) return
      const link = await createLink(user, "password_reset", user.email, PASSWORD_RESET_TTL_MS)
      await mail.send({ kind: "password_reset", to: user.email, name: user.name, ...link })
    })
  }

  async function checkPasswordReset(token: string, meta: RequestMeta = {}) {
    await countLink(meta)
    return { email: requireOpen(await lookUpLink(token, "password_reset")).email }
  }

  /** Set a new password with a link. Ends every session, this browser's included. */
  async function resetPassword(
    input: { token: string; password: string },
    meta: RequestMeta = {},
  ): Promise<{ email: string }> {
    await countLink(meta)
    const link = requireOpen(await lookUpLink(input.token, "password_reset"))
    const done = await store.resetPassword({
      tokenId: link.id,
      userId: link.userId,
      email: link.email,
      passwordHash: await hashPassword(input.password),
    })
    if (!done) throw linkUsed()
    await deps.onSessionsEnded(link.userId)
    // Earlier wrong guesses must not keep the owner out with the right password.
    await deps.loginLimiters.perAccount.reset(loginAccountKey(link.email))
    const user = await store.findUserById(link.userId)
    notify({
      kind: "password_changed",
      to: link.email,
      name: user?.name ?? null,
      at: new Date(now()),
    })
    await record(link.userId, "account.password_reset", meta)
    return { email: link.email }
  }

  async function changePassword(
    session: Session,
    input: { currentPassword: string; newPassword: string },
    meta: RequestMeta = {},
  ): Promise<void> {
    const { userId, sessionId } = personIn(session)
    await requirePassword(userId, input.currentPassword)
    if (input.newPassword === input.currentPassword) {
      throw new AuthError("SAME_PASSWORD", "Choose a password you are not using now.", 400)
    }
    await store.changePassword({
      userId,
      passwordHash: await hashPassword(input.newPassword),
      keepSessionId: sessionId,
    })
    await deps.onSessionsEnded(userId)
    notify({
      kind: "password_changed",
      to: session.user.email,
      name: session.user.name ?? null,
      at: new Date(now()),
    })
    await record(userId, "account.password_changed", meta)
  }

  // --- address -------------------------------------------------------------

  /** After signing up. Silent when mail is not set up. */
  function welcome(session: Session): void {
    if (!mail.delivers || session.user.emailVerified !== false) return
    deps.inBackground("mail:confirm_email", async () => {
      const user = await userIn(session)
      const link = await createLink(user, "email_verify", user.email, EMAIL_CONFIRM_TTL_MS)
      await mail.send({ kind: "confirm_email", to: user.email, name: user.name, ...link })
    })
  }

  async function resendConfirmation(session: Session): Promise<{ email: string }> {
    const user = await userIn(session)
    if (user.emailVerifiedAt) {
      throw new AuthError("EMAIL_ALREADY_VERIFIED", "Your email address is confirmed.", 409)
    }
    requireMail()
    await spendAttempt(
      limiters.confirmMail,
      user.id,
      "We sent you several emails already. Wait a while, and check your spam folder.",
    )
    const link = await createLink(user, "email_verify", user.email, EMAIL_CONFIRM_TTL_MS)
    await sendOrFail({ kind: "confirm_email", to: user.email, name: user.name, ...link })
    return { email: user.email }
  }

  async function findConfirmation(token: string): Promise<AccountTokenRecord> {
    return requireOpen(
      (await lookUpLink(token, "email_verify")) ?? (await lookUpLink(token, "email_change")),
    )
  }

  async function checkEmailLink(token: string, meta: RequestMeta = {}) {
    await countLink(meta)
    const link = await findConfirmation(token)
    return { email: link.email, change: link.purpose === "email_change" }
  }

  /** The button on the page a confirmation link opens, for both kinds of link. */
  async function confirmEmail(token: string, meta: RequestMeta = {}) {
    await countLink(meta)
    const link = await findConfirmation(token)
    const input = { tokenId: link.id, userId: link.userId, email: link.email }
    if (link.purpose === "email_verify") {
      if (!(await store.confirmEmail(input))) throw linkUsed()
      await record(link.userId, "account.email_confirmed", meta)
      return { email: link.email, change: false }
    }
    const before = await store.findUserById(link.userId)
    const outcome = await store.changeEmail(input)
    if (outcome === "email_taken") throw emailTaken()
    if (outcome === "link_used" || !before) throw linkUsed()
    notify({
      kind: "email_changed",
      to: before.email,
      name: before.name,
      newEmail: link.email,
    })
    await record(link.userId, "account.email_changed", meta, {
      from: before.email,
      to: link.email,
    })
    return { email: link.email, change: true }
  }

  function emailTaken(): AuthError {
    return new AuthError("EMAIL_TAKEN", "Another account uses this address already.", 409)
  }

  /**
   * Ask for another address. Nothing changes until somebody presses the
   * button in the mail to the new one. The old address hears about it at once,
   * while its owner can still stop it by resetting the password.
   */
  async function requestEmailChange(
    session: Session,
    input: { email: string; password: string },
    meta: RequestMeta = {},
  ): Promise<{ pendingEmail: string }> {
    requireMail()
    const user = await userIn(session)
    await requirePassword(user.id, input.password)
    if (input.email === user.email) {
      throw new AuthError("SAME_EMAIL", "This is your address already.", 400)
    }
    await spendAttempt(limiters.confirmMail, user.id, TOO_MANY_MAILS)
    if (await store.findUserByEmail(input.email)) throw emailTaken()
    const link = await createLink(user, "email_change", input.email, EMAIL_CONFIRM_TTL_MS)
    await sendOrFail({ kind: "confirm_new_email", to: input.email, name: user.name, ...link })
    notify({
      kind: "email_change_requested",
      to: user.email,
      name: user.name,
      newEmail: input.email,
    })
    await record(user.id, "account.email_change_requested", meta, { to: input.email })
    return { pendingEmail: input.email }
  }

  async function cancelEmailChange(session: Session): Promise<void> {
    await store.closeAccountTokens(session.user.id, "email_change")
  }

  // --- account page --------------------------------------------------------

  async function getAccount(session: Session): Promise<AccountView> {
    const user = await userIn(session)
    const [twoStep, pending] = await Promise.all([
      store.findTwoStep(user.id),
      store.findOpenAccountToken(user.id, "email_change"),
    ])
    const on = twoStep?.confirmedAt != null
    return {
      email: user.email,
      name: user.name,
      emailVerified: user.emailVerifiedAt !== null,
      pendingEmail: pending?.email ?? null,
      twoStep: { on, recoveryCodesLeft: on ? await store.countRecoveryCodes(user.id) : 0 },
    }
  }

  async function updateName(session: Session, name: string): Promise<void> {
    await store.updateUserName(session.user.id, name)
  }

  async function listSessions(session: Session): Promise<SessionView[]> {
    const { userId, sessionId } = personIn(session)
    const rows = await store.listUsableSessions(userId, {
      now: new Date(now()),
      usedAfter: new Date(now() - SESSION_IDLE_MS),
    })
    return rows
      .filter((row) => isSessionUsable(row, now()))
      .map((row) => ({
        id: row.id,
        device: describeDevice(row.userAgent),
        createdAt: row.createdAt.toISOString(),
        lastUsedAt: row.lastUsedAt.toISOString(),
        current: row.id === sessionId,
      }))
  }

  async function signOutSession(
    session: Session,
    id: string,
    meta: RequestMeta = {},
  ): Promise<void> {
    if (!(await store.revokeSession(session.user.id, id))) {
      throw new AuthError("SESSION_NOT_FOUND", "That device is signed out already.", 404)
    }
    await deps.onSessionsEnded(session.user.id)
    await record(session.user.id, "account.session_ended", meta, { count: 1 })
  }

  async function signOutOthers(session: Session, meta: RequestMeta = {}): Promise<number> {
    const { userId, sessionId } = personIn(session)
    const ended = await store.revokeOtherSessions(userId, sessionId)
    if (ended === 0) return 0
    await deps.onSessionsEnded(userId)
    await record(userId, "account.session_ended", meta, { count: ended })
    return ended
  }

  // --- two-step sign-in ----------------------------------------------------

  const sealedFor = (userId: string) => `two-step:${userId}`

  /**
   * Start setting it up. It does not count until `confirmTwoStep()`. Somebody
   * who has not confirmed their address cannot: they might have signed up with
   * somebody else's, and would lock the real owner out for good.
   */
  async function startTwoStep(
    session: Session,
    password: string,
  ): Promise<{ secret: string; url: string }> {
    const user = await userIn(session)
    if (mail.delivers && !user.emailVerifiedAt) {
      throw new AuthError(
        "EMAIL_NOT_VERIFIED",
        "Confirm your email address first. Then you can turn on two-step sign-in.",
        403,
      )
    }
    await requirePassword(user.id, password)
    const secret = generateTotpSecret()
    const sealed = deps.secrets.seal(secret, sealedFor(user.id))
    if (!(await store.startTwoStep(user.id, sealed))) throw alreadyOn()
    return { secret, url: otpauthUrl(secret, user.email) }
  }

  function alreadyOn(): AuthError {
    return new AuthError("TWO_STEP_ALREADY_ON", "Two-step sign-in is on already.", 409)
  }

  async function confirmTwoStep(
    session: Session,
    code: string,
    meta: RequestMeta = {},
  ): Promise<{ recoveryCodes: string[] }> {
    const user = await userIn(session)
    const row = await store.findTwoStep(user.id)
    if (row?.confirmedAt) throw alreadyOn()
    if (!row) throw new AuthError("TWO_STEP_OFF", "Start the setup again.", 409)
    await countCode(user.id)
    const secret = openSecret(row.sealedSecret, user.id)
    const step = matchTotpStep(secret, digitsOf(code) ?? "", now())
    if (step === null) throw wrongCode()
    const recoveryCodes = generateRecoveryCodes()
    const confirmed = await store.confirmTwoStep({
      userId: user.id,
      sealedSecret: row.sealedSecret,
      step,
      codeHashes: recoveryCodes.map((c) => hashRecoveryCode(user.id, c)),
    })
    if (!confirmed) throw new AuthError("TWO_STEP_OFF", "Start the setup again.", 409)
    await codeWasRight(user.id)
    notify({ kind: "two_step_on", to: user.email, name: user.name })
    await record(user.id, "account.two_step_on", meta)
    return { recoveryCodes }
  }

  /** Recovery codes are only hashed. So they still get somebody in when this fails. */
  function openSecret(sealed: string, userId: string): string {
    try {
      return deps.secrets.open(sealed, sealedFor(userId))
    } catch (cause) {
      throw new AuthError(
        "TWO_STEP_UNAVAILABLE",
        "We can't check codes from your app any more. Log in with a recovery code, then set up two-step sign-in again.",
        503,
        {
          cause: new Error("a two-step secret does not open: was ENCRYPTION_KEY changed?", {
            cause,
          }),
        },
      )
    }
  }

  function wrongCode(status: 400 | 401 = 400): AuthError {
    return new AuthError(
      "WRONG_CODE",
      "That code is not right. Each code works once: wait for the next one.",
      status,
    )
  }

  function digitsOf(code: string): string | null {
    const digits = code.replace(/\s/g, "")
    return /^\d{6}$/.test(digits) ? digits : null
  }

  async function countCode(userId: string): Promise<void> {
    await spendAttempt(limiters.code, userId, "Too many codes. Wait 15 minutes, then try again.")
    await spendAttempt(limiters.codeDay, userId, "Too many codes today. Try again tomorrow.")
  }

  async function codeWasRight(userId: string): Promise<void> {
    await Promise.all([limiters.code.reset(userId), limiters.codeDay.reset(userId)])
  }

  /** Accept a code from the app or a recovery code, each of them once. */
  async function useCode(userId: string, input: string): Promise<"app" | "recovery" | null> {
    await countCode(userId)
    const row = await store.findTwoStep(userId)
    if (!row?.confirmedAt) return null
    const digits = digitsOf(input)
    const recovery = digits === null ? parseRecoveryCode(input) : null
    let used: "app" | "recovery" | null = null
    if (digits !== null) {
      const secret = openSecret(row.sealedSecret, userId)
      const step = matchTotpStep(secret, digits, now())
      if (step !== null && (await store.useTwoStepStep(userId, step))) used = "app"
    } else if (recovery !== null) {
      if (await store.useRecoveryCode(userId, hashRecoveryCode(userId, recovery))) used = "recovery"
    }
    if (used) await codeWasRight(userId)
    return used
  }

  async function requireCode(userId: string, code: string): Promise<void> {
    if (!(await store.findTwoStep(userId))?.confirmedAt) {
      throw new AuthError("TWO_STEP_OFF", "Two-step sign-in is off.", 409)
    }
    if ((await useCode(userId, code)) === null) throw wrongCode()
  }

  async function turnOffTwoStep(
    session: Session,
    input: { password: string; code: string },
    meta: RequestMeta = {},
  ): Promise<void> {
    const user = await userIn(session)
    await requirePassword(user.id, input.password)
    await requireCode(user.id, input.code)
    await store.removeTwoStep(user.id)
    notify({ kind: "two_step_off", to: user.email, name: user.name })
    await record(user.id, "account.two_step_off", meta)
  }

  /** New recovery codes; the old ones stop working. */
  async function renewRecoveryCodes(
    session: Session,
    input: { password: string; code: string },
    meta: RequestMeta = {},
  ): Promise<{ recoveryCodes: string[] }> {
    const user = await userIn(session)
    await requirePassword(user.id, input.password)
    await requireCode(user.id, input.code)
    const recoveryCodes = generateRecoveryCodes()
    await store.replaceRecoveryCodes(
      user.id,
      recoveryCodes.map((code) => hashRecoveryCode(user.id, code)),
    )
    await record(user.id, "account.recovery_codes_renewed", meta)
    return { recoveryCodes }
  }

  /** The second step of signing in: a challenge from `loginUser()` and a code. */
  async function finishSignIn(
    input: { challenge: string; code: string },
    meta: RequestMeta = {},
  ): Promise<AuthResult> {
    await countLink(meta)
    const again = () =>
      new AuthError("SIGN_IN_AGAIN", "This took too long. Enter your password again.", 401)
    const challenge = await lookUpLink(input.challenge, "sign_in")
    if (
      !challenge ||
      challenge.usedAt ||
      challenge.replacedAt ||
      challenge.expiresAt.getTime() <= now() ||
      !(await store.countTokenAttempt(challenge.id, CODE_TRIES_PER_SIGN_IN))
    ) {
      throw again()
    }
    const used = await useCode(challenge.userId, input.code)
    if (!used) throw wrongCode(401)
    const user = await store.findUserById(challenge.userId)
    const result =
      user && (await startProvenSession(store, user, { challengeId: challenge.id }, meta, now()))
    if (!user || !result) throw again()
    await record(user.id, "account.signed_in", meta, {
      device: describeDevice(meta.userAgent),
      secondStep: used === "app" ? "code" : "recovery code",
    })
    return result
  }

  /** The trace of a sign-in without a second step. */
  async function recordSignIn(session: Session, meta: RequestMeta): Promise<void> {
    await record(session.user.id, "account.signed_in", meta, {
      device: describeDevice(meta.userAgent),
    })
  }

  // --- workspaces ----------------------------------------------------------

  async function listWorkspaces(session: Session) {
    const rows = await store.listWorkspacesOfUser(session.user.id)
    // A role we do not know opens nothing, so that workspace is not on offer.
    return rows.flatMap(({ workspaceId, name, logoUrl, role }) =>
      isWorkspaceRole(role)
        ? [{ id: workspaceId, name, logoUrl, role, current: workspaceId === session.workspaceId }]
        : [],
    )
  }

  async function switchWorkspace(session: Session, workspaceId: string): Promise<void> {
    const { userId, sessionId } = personIn(session)
    const memberships = await store.listMembershipsForUser(userId)
    if (!memberships.some((m) => m.workspaceId === workspaceId && isWorkspaceRole(m.role))) {
      throw new AuthError("NOT_A_MEMBER", "You are not in this workspace any more.", 404)
    }
    await store.setSessionWorkspace(userId, sessionId, workspaceId)
  }

  /** Create a workspace and continue in it. */
  async function createWorkspace(
    session: Session,
    name: string,
    meta: RequestMeta = {},
  ): Promise<{ workspaceId: string }> {
    const { userId, sessionId } = personIn(session)
    await spendAttempt(
      limiters.newWorkspace,
      userId,
      "You created several workspaces today. Try again tomorrow.",
    )
    const workspaceId =
      (await store.createWorkspaceForUser({
        userId,
        name,
        slug: await uniqueWorkspaceSlug(store, name),
      })) ?? (await store.createWorkspaceForUser({ userId, name, slug: randomWorkspaceSlug(name) }))
    if (!workspaceId) throw new AuthError("NO_WORKSPACE", "Could not create the workspace.", 500)
    await store.setSessionWorkspace(userId, sessionId, workspaceId)
    await store.recordAccountChange({
      userId,
      action: "workspace.created",
      after: { name },
      workspaceId,
      correlationId: meta.requestId,
    })
    return { workspaceId }
  }

  // --- invitations ---------------------------------------------------------

  async function findUsableInvitation(token: string): Promise<InvitationRecord> {
    const invite = await store.findInvitation(hashSessionToken(token))
    if (!invite) {
      throw new AuthError(
        "LINK_UNKNOWN",
        "This invitation link is not valid. If you got a newer invitation, use the link in that one.",
        404,
      )
    }
    if (invite.acceptedAt) {
      throw new AuthError(
        "LINK_USED",
        "This invitation was already used. If that was you, sign in to open the workspace.",
        410,
      )
    }
    // An invitation is worth what its sender may do today. Otherwise somebody
    // could invite their private address before they are removed.
    const sender = ROLE_RANK[invite.inviterRole ?? ""] ?? 0
    const needed = Math.max(ROLE_RANK.admin ?? 0, ROLE_RANK[invite.role] ?? 0)
    if (invite.revokedAt || sender < needed) {
      throw new AuthError(
        "INVITE_REVOKED",
        "This invitation was withdrawn. Ask your team for a new one.",
        410,
      )
    }
    if (invite.expiresAt.getTime() <= now()) {
      throw new AuthError(
        "LINK_EXPIRED",
        "This invitation has expired. Ask your team for a new one.",
        410,
      )
    }
    return invite
  }

  async function checkInvitation(
    token: string,
    session: Session | null,
    meta: RequestMeta = {},
  ): Promise<InvitationView> {
    await countLink(meta)
    const invite = await findUsableInvitation(token)
    const view = {
      workspaceName: invite.workspaceName,
      role: roleOf(invite.role),
      email: invite.email,
      inviterName: invite.inviterName,
      expiresAt: invite.expiresAt.toISOString(),
      signedInAs: session?.user.email ?? null,
    }
    if (!session) {
      const account = await store.findUserByEmail(invite.email)
      return { ...view, next: account ? "sign_in" : "create_account" }
    }
    if (session.user.email !== invite.email) return { ...view, next: "switch_account" }
    const isMember = session.memberships.some((m) => m.workspaceId === invite.workspaceId)
    return { ...view, next: isMember ? "open_workspace" : "join" }
  }

  /**
   * Accept an invitation. A new person gets an account and a session; somebody
   * who is signed in with the invited address joins and continues in the new
   * workspace. This does not depend on SIGNUP_MODE: being invited is the
   * permission to join.
   */
  async function acceptInvitation(
    input: { token: string; name?: string; password?: string },
    session: Session | null,
    meta: RequestMeta = {},
  ): Promise<{ workspaceId: string; signedIn: AuthResult | null }> {
    await countLink(meta)
    const invite = await findUsableInvitation(input.token)
    const tokenHash = hashSessionToken(input.token)

    if (session && session.user.email !== invite.email) {
      throw new AuthError(
        "INVITE_WRONG_ACCOUNT",
        `This invitation is for ${invite.email}. You are signed in as ${session.user.email}.`,
        409,
      )
    }
    const needsSignIn = () =>
      new AuthError(
        "INVITE_NEEDS_SIGN_IN",
        `${invite.email} has an account already. Sign in to join.`,
        409,
      )
    let person: { userId: string } | { name: string; passwordHash: string }
    if (session) {
      person = { userId: session.user.id }
    } else {
      if (await store.findUserByEmail(invite.email)) throw needsSignIn()
      if (!input.name || !input.password) {
        throw new AuthError("VALIDATION_ERROR", "Enter your name and choose a password.", 400)
      }
      person = { name: input.name, passwordHash: await hashPassword(input.password) }
    }

    const outcome = await store.acceptInvitation({ tokenHash, person })
    if (outcome.status === "email_taken") throw needsSignIn()
    // Somebody was faster, or it was withdrawn: say which.
    if (outcome.status !== "accepted") {
      await findUsableInvitation(input.token)
      throw linkUsed()
    }
    const { userId, workspaceId, membershipId } = outcome
    if (outcome.joined) {
      await deps.onJoined({ workspaceId, membershipId, userId, correlationId: meta.requestId })
    }
    await store.recordAccountChange({
      userId,
      action: "invite.accepted",
      after: { email: invite.email, role: invite.role },
      workspaceId,
      correlationId: meta.requestId,
    })
    if (session) {
      await store.setSessionWorkspace(userId, personIn(session).sessionId, workspaceId)
      return { workspaceId, signedIn: null }
    }
    const user = await store.findUserById(userId)
    if (!user) throw new Error("account: the invited person has no account after accepting")
    const signedIn = await startSession(store, user, meta, now(), workspaceId)
    welcome(signedIn.session)
    return { workspaceId, signedIn }
  }

  async function record(
    userId: string,
    action: string,
    meta: RequestMeta,
    after?: unknown,
  ): Promise<void> {
    await store.recordAccountChange({ userId, action, after, correlationId: meta.requestId })
  }

  return {
    requestPasswordReset,
    checkPasswordReset,
    resetPassword,
    changePassword,
    welcome,
    resendConfirmation,
    checkEmailLink,
    confirmEmail,
    requestEmailChange,
    cancelEmailChange,
    getAccount,
    updateName,
    listSessions,
    signOutSession,
    signOutOthers,
    startTwoStep,
    confirmTwoStep,
    turnOffTwoStep,
    renewRecoveryCodes,
    finishSignIn,
    recordSignIn,
    listWorkspaces,
    switchWorkspace,
    createWorkspace,
    checkInvitation,
    acceptInvitation,
  }
}

export type AccountService = ReturnType<typeof createAccountService>
