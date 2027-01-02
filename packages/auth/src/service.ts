import { AuthError } from "./errors"
import { hashPassword, verifyPassword } from "./password"
import { createLoginRateLimiters, spendAttempt, type LoginRateLimiters } from "./rate-limit"
import { loginSchema, signupSchema, type LoginInput, type SignupInput } from "./schemas"
import { devSession, isWorkspaceRole, type Session, type SessionMembership } from "./session"
import type { AuthSessionRecord, AuthStore, AuthUserRecord, NewSession, SignInProof } from "./store"
import {
  generateSessionToken,
  hashAccountToken,
  hashSessionToken,
  tokenHashesEqual,
} from "./tokens"

/**
 * Signing in and out with email and password (spec 04). Everything else about
 * an account is in `account-service.ts`. Framework-free: Hono handlers call
 * these functions with an `AuthStore`; all SQL lives in `@unsealed-crm/database`.
 * The `Session` shape returned here is the contract `requirePermission()`
 * consumes.
 */

const MINUTE_MS = 60 * 1000
const DAY_MS = 24 * 60 * MINUTE_MS

/** A session ends after this, however much it is used. */
export const SESSION_TTL_MS = 30 * DAY_MS

/**
 * A session nobody used for this long ends earlier: the forgotten sign-in on a
 * borrowed computer. Two weeks, so that a holiday does not sign people out.
 */
export const SESSION_IDLE_MS = 14 * DAY_MS

/** `last_used_at` is written at most this often, not on every request. */
const TOUCH_EVERY_MS = MINUTE_MS

/** How long the code may take after the password was right. */
export const SIGN_IN_CODE_TTL_MS = 10 * MINUTE_MS

/** Generic login failure — never reveals whether the email exists. */
export const GENERIC_LOGIN_FAILURE = "Invalid email or password"

export type RequestMeta = {
  ip?: string
  userAgent?: string | null
  /** Ties audit rows to the request they came from. */
  requestId?: string
}

export type AuthResult = {
  session: Session
  /** Raw token: set it as the session cookie, never store or log it. */
  token: string
  expiresAt: Date
}

/**
 * With two-step sign-in the right password opens nothing yet: `challenge` can
 * only be exchanged for a session together with a code.
 */
export type LoginResult =
  | ({ status: "signed_in" } & AuthResult)
  | { status: "code_needed"; challenge: string; expiresAt: Date }

export function slugifyWorkspace(name: string): string {
  const base =
    name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "workspace"
  return base
}

/**
 * A role we do not know gives no membership, so its holder is refused in that
 * workspace (see `roleInWorkspace()`) instead of being let in to read it.
 */
function toSessionMemberships(rows: { workspaceId: string; role: string }[]): SessionMembership[] {
  return rows.flatMap(({ workspaceId, role }) =>
    isWorkspaceRole(role) ? [{ workspaceId, role }] : [],
  )
}

function buildSession(
  user: AuthUserRecord,
  membershipRows: { workspaceId: string; role: string }[],
  row: { id: string; workspaceId: string | null; expiresAt: Date },
): Session {
  return {
    user: {
      id: user.id,
      email: user.email,
      ...(user.name ? { name: user.name } : {}),
      ...(user.systemRole === "system_admin" ? { systemRole: "system_admin" as const } : {}),
      emailVerified: user.emailVerifiedAt !== null,
    },
    memberships: toSessionMemberships(membershipRows),
    ...(row.workspaceId === null ? {} : { workspaceId: row.workspaceId }),
    sessionId: row.id,
    expiresAt: row.expiresAt.toISOString(),
  }
}

/** A free address for a new workspace: "acme", "acme-1" and so on, then a random one. */
export async function uniqueWorkspaceSlug(store: AuthStore, name: string): Promise<string> {
  const base = slugifyWorkspace(name)
  for (const slug of [base, `${base}-1`, `${base}-2`]) {
    if (!(await store.findWorkspaceBySlug(slug))) return slug
  }
  return randomWorkspaceSlug(base)
}

/** For names that many people choose, and for two people choosing one at the same moment. */
export function randomWorkspaceSlug(name: string): string {
  return `${slugifyWorkspace(name)}-${hashSessionToken(generateSessionToken()).slice(0, 8)}`
}

/**
 * A session that is ready to be stored, and what the caller gets once it is.
 * The person continues in `workspaceId`, else where they worked last, else in
 * the workspace they have the most to say in. Without any workspace they are
 * still signed in: that is how somebody who was removed from one accepts an
 * invitation to another.
 */
async function prepareSession(
  store: AuthStore,
  user: AuthUserRecord,
  meta: RequestMeta,
  now: number,
  workspaceId?: string,
): Promise<{ input: NewSession; opened: (row: AuthSessionRecord) => Promise<AuthResult> }> {
  const membershipRows = await store.listMembershipsForUser(user.id)
  const wanted = workspaceId ?? (await store.findLastWorkspaceId(user.id))
  const active =
    membershipRows.find((m) => m.workspaceId === wanted) ??
    membershipRows.find((m) => m.role === "owner") ??
    membershipRows.find((m) => m.role === "admin") ??
    membershipRows[0]
  // A fresh CSPRNG token on every login: fixation-safe by construction.
  const token = generateSessionToken()
  const expiresAt = new Date(now + SESSION_TTL_MS)
  return {
    input: {
      userId: user.id,
      workspaceId: active?.workspaceId ?? null,
      tokenHash: hashSessionToken(token),
      expiresAt,
      userAgent: meta.userAgent ?? null,
    },
    opened: async (row) => {
      await store.touchLastLogin(user.id).catch(() => undefined)
      return { session: buildSession(user, membershipRows, row), token, expiresAt }
    },
  }
}

/** Sign in somebody whose account was made in this very request. */
export async function startSession(
  store: AuthStore,
  user: AuthUserRecord,
  meta: RequestMeta = {},
  now = Date.now(),
  workspaceId?: string,
): Promise<AuthResult> {
  const { input, opened } = await prepareSession(store, user, meta, now, workspaceId)
  return opened(await store.createSession(input))
}

/** Sign in somebody who was just checked. Null when that does not count any more. */
export async function startProvenSession(
  store: AuthStore,
  user: AuthUserRecord,
  proof: SignInProof,
  meta: RequestMeta = {},
  now = Date.now(),
): Promise<AuthResult | null> {
  const { input, opened } = await prepareSession(store, user, meta, now)
  const row = await store.createProvenSession(input, proof)
  return row && opened(row)
}

/** Signup: user + workspace + owner membership in one store transaction. */
export async function signupUser(
  store: AuthStore,
  raw: SignupInput,
  meta: RequestMeta = {},
  now = Date.now(),
): Promise<AuthResult> {
  const input = signupSchema.parse(raw)
  const taken = () => new AuthError("EMAIL_TAKEN", "An account with this email already exists", 409)
  if (await store.findUserByEmail(input.email)) throw taken()
  const workspaceName = input.workspaceName ?? `${input.name}'s workspace`
  const created = await store.createUserWithWorkspace({
    email: input.email,
    name: input.name,
    passwordHash: await hashPassword(input.password),
    workspaceName,
    workspaceSlug: await uniqueWorkspaceSlug(store, workspaceName),
  })
  // Somebody else, or the same person in another tab, was faster.
  const user = created && (await store.findUserById(created.userId))
  if (!created || !user) throw taken()
  return startSession(store, user, meta, now, created.workspaceId)
}

/** No user has this id, so looking it up costs a query and finds nothing. */
const NO_USER_ID = "00000000-0000-0000-0000-000000000000"

let decoy: Promise<string> | undefined

/**
 * A hash of a random password nobody knows, made once per process.
 *
 * Checking a password is deliberately slow. Skipping that work for an unknown
 * email would make the answer noticeably faster and reveal which addresses
 * have accounts, so `loginUser` checks against this hash instead.
 */
function decoyPasswordHash(): Promise<string> {
  return (decoy ??= hashPassword(generateSessionToken()).catch((err: unknown) => {
    // Try again next time rather than failing every login from here on.
    decoy = undefined
    throw err
  }))
}

const TOO_MANY_LOGINS = "Too many login attempts. Wait ten minutes, then try again."

/** The limiter key of an account's password attempts. */
export function loginAccountKey(email: string): string {
  return `account:${email}`
}

/**
 * Login. Failures are generic (`INVALID_CREDENTIALS`, 401) whether the
 * email is unknown or the password is wrong, and both do the same work so
 * they take the same time. Rate limits apply per IP and per account before
 * any credential check.
 *
 * Somebody with two-step sign-in gets a challenge instead of a session; see
 * `finishSignIn()` in `account-service.ts`.
 */
export async function loginUser(
  store: AuthStore,
  raw: LoginInput,
  meta: RequestMeta = {},
  limiters: LoginRateLimiters = createLoginRateLimiters(),
  now = Date.now(),
): Promise<LoginResult> {
  const input = loginSchema.parse(raw)
  const accountKey = loginAccountKey(input.email)
  // The address first: once it is blocked, its attempts must not also use up
  // the account's budget and lock the real owner out.
  await spendAttempt(limiters.perIp, `ip:${meta.ip ?? "unknown"}`, TOO_MANY_LOGINS, now)
  await spendAttempt(limiters.perAccount, accountKey, TOO_MANY_LOGINS, now)
  // Made before the lookup, so the first login after a start is equally slow
  // for every address rather than only for unknown ones.
  const unknownHash = await decoyPasswordHash()
  const user = await store.findUserByEmail(input.email)
  const storedHash = await store.getPasswordHash(user?.id ?? NO_USER_ID)
  const matches = await verifyPassword(input.password, storedHash ?? unknownHash)
  const refused = () => new AuthError("INVALID_CREDENTIALS", GENERIC_LOGIN_FAILURE, 401)
  if (!user || !storedHash || !matches) throw refused()
  await limiters.perAccount.reset(accountKey)
  const twoStep = await store.findTwoStep(user.id)
  if (!twoStep?.confirmedAt) {
    const result = await startProvenSession(store, user, { passwordHash: storedHash }, meta, now)
    if (!result) throw refused()
    return { status: "signed_in", ...result }
  }
  const challenge = generateSessionToken()
  const expiresAt = new Date(now + SIGN_IN_CODE_TTL_MS)
  const created = await store.createAccountToken({
    userId: user.id,
    purpose: "sign_in",
    email: user.email,
    tokenHash: hashAccountToken("sign_in", challenge),
    expiresAt,
    passwordHash: storedHash,
  })
  if (!created) throw refused()
  return { status: "code_needed", challenge, expiresAt }
}

/** Logout: server-side revocation. Idempotent — unknown tokens are a no-op. */
export async function logoutUser(
  store: AuthStore,
  rawToken: string | null | undefined,
): Promise<void> {
  if (!rawToken) return
  await store.revokeSessionByTokenHash(hashSessionToken(rawToken))
}

/** Could this session still be used? The cookie never decides that. */
export function isSessionUsable(row: AuthSessionRecord, now: number): boolean {
  return (
    row.revokedAt === null &&
    row.expiresAt.getTime() > now &&
    row.lastUsedAt.getTime() > now - SESSION_IDLE_MS
  )
}

/**
 * Resolve a raw session token to the `Session` contract. Returns null for
 * unknown, expired, unused or revoked sessions.
 *
 * Roles and memberships are read on every request, so a change applies to the
 * next one. Somebody who was removed from the workspace they were working in
 * stays signed in but without an active workspace. They are not moved to
 * another one silently: the page they have open would then save into the
 * wrong workspace.
 */
export async function resolveSession(
  store: AuthStore,
  rawToken: string | null | undefined,
  now = Date.now(),
): Promise<Session | null> {
  if (!rawToken || rawToken.length < 16) return null
  const tokenHash = hashSessionToken(rawToken)
  const row = await store.findSessionByTokenHash(tokenHash)
  if (!row || !tokenHashesEqual(row.tokenHash, tokenHash)) return null
  if (!isSessionUsable(row, now)) return null
  const user = await store.findUserById(row.userId)
  if (!user) return null
  const memberships = await store.listMembershipsForUser(user.id)
  if (now - row.lastUsedAt.getTime() >= TOUCH_EVERY_MS) {
    await store.touchSession(row.id).catch(() => undefined)
  }
  const isMember = memberships.some((m) => m.workspaceId === row.workspaceId)
  return buildSession(user, memberships, { ...row, workspaceId: isMember ? row.workspaceId : null })
}

export { devSession }
