import { AuthError } from "./errors"
import { hashPassword, verifyPassword } from "./password"
import {
  createLoginRateLimiters,
  RateLimitedError,
  type LoginRateLimiters,
  type RateLimiter,
} from "./rate-limit"
import { loginSchema, signupSchema, type LoginInput, type SignupInput } from "./schemas"
import { devSession, isWorkspaceRole, type Session, type SessionMembership } from "./session"
import type { AuthStore } from "./store"
import { generateSessionToken, hashSessionToken, tokenHashesEqual } from "./tokens"

/**
 * Email+password auth service (Wave-1, spec 04). Framework-free: Hono
 * handlers and Next.js code call these functions with an `AuthStore`; all
 * SQL lives in `@unsealed-crm/database`. The `Session` shape returned here is
 * the unchanged contract `requirePermission()` consumes.
 */

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000

/** Generic login failure — never reveals whether the email exists. */
export const GENERIC_LOGIN_FAILURE = "Invalid email or password"

export type RequestMeta = {
  ip?: string
  userAgent?: string | null
}

export type AuthResult = {
  session: Session
  /** Raw token: set it as the session cookie, never store or log it. */
  token: string
  expiresAt: Date
}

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
  user: { id: string; email: string; name: string | null; systemRole?: string | null },
  membershipRows: { workspaceId: string; role: string }[],
  workspaceId: string,
  expiresAt: Date,
): Session {
  return {
    user: {
      id: user.id,
      email: user.email,
      ...(user.name ? { name: user.name } : {}),
      ...(user.systemRole === "system_admin" ? { systemRole: "system_admin" as const } : {}),
    },
    memberships: toSessionMemberships(membershipRows),
    workspaceId,
    expiresAt: expiresAt.toISOString(),
  }
}

async function uniqueWorkspaceSlug(store: AuthStore, base: string): Promise<string> {
  let slug = base
  for (let attempt = 0; attempt < 100; attempt++) {
    const existing = await store.findWorkspaceBySlug(attempt === 0 ? slug : `${base}-${attempt}`)
    if (!existing) return attempt === 0 ? slug : `${base}-${attempt}`
    slug = `${base}-${attempt}`
  }
  throw new AuthError("NO_WORKSPACE", "Could not allocate a workspace slug", 500)
}

async function issueSession(
  store: AuthStore,
  user: { id: string; email: string; name: string | null },
  membershipRows: { workspaceId: string; role: string }[],
  meta: RequestMeta,
  now: number,
): Promise<AuthResult> {
  // Prefer an owned/admin workspace, else the first membership.
  const active =
    membershipRows.find((m) => m.role === "owner") ??
    membershipRows.find((m) => m.role === "admin") ??
    membershipRows[0]
  if (!active) throw new AuthError("NO_WORKSPACE", "Account has no workspace", 403)
  // A fresh CSPRNG token on every login: fixation-safe by construction.
  const token = generateSessionToken()
  const tokenHash = hashSessionToken(token)
  const expiresAt = new Date(now + SESSION_TTL_MS)
  await store.createSession({
    userId: user.id,
    workspaceId: active.workspaceId,
    tokenHash,
    expiresAt,
    userAgent: meta.userAgent ?? null,
  })
  await store.touchLastLogin(user.id).catch(() => undefined)
  return {
    session: buildSession(user, membershipRows, active.workspaceId, expiresAt),
    token,
    expiresAt,
  }
}

/** Signup: user + workspace + owner membership in one store transaction. */
export async function signupUser(
  store: AuthStore,
  raw: SignupInput,
  meta: RequestMeta = {},
  now = Date.now(),
): Promise<AuthResult> {
  const input = signupSchema.parse(raw)
  const existing = await store.findUserByEmail(input.email)
  if (existing) throw new AuthError("EMAIL_TAKEN", "An account with this email already exists", 409)
  const workspaceName = input.workspaceName ?? `${input.name}'s workspace`
  const slug = await uniqueWorkspaceSlug(store, slugifyWorkspace(workspaceName))
  const passwordHash = await hashPassword(input.password)
  const { userId, workspaceId } = await store.createUserWithWorkspace({
    email: input.email,
    name: input.name,
    passwordHash,
    workspaceName,
    workspaceSlug: slug,
  })
  const user = (await store.findUserById(userId)) ?? {
    id: userId,
    email: input.email,
    name: input.name,
  }
  const memberships = await store.listMembershipsForUser(userId)
  const token = generateSessionToken()
  const expiresAt = new Date(now + SESSION_TTL_MS)
  await store.createSession({
    userId,
    workspaceId,
    tokenHash: hashSessionToken(token),
    expiresAt,
    userAgent: meta.userAgent ?? null,
  })
  return { session: buildSession(user, memberships, workspaceId, expiresAt), token, expiresAt }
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

async function spendLoginAttempt(limiter: RateLimiter, key: string, now: number): Promise<void> {
  const { allowed, retryAfterMs } = await limiter.consume(key, now)
  if (!allowed) {
    throw new RateLimitedError("Too many login attempts. Try again later.", retryAfterMs)
  }
}

/**
 * Login. Failures are generic (`INVALID_CREDENTIALS`, 401) whether the
 * email is unknown or the password is wrong, and both do the same work so
 * they take the same time. Rate limits apply per IP and per account before
 * any credential check.
 */
export async function loginUser(
  store: AuthStore,
  raw: LoginInput,
  meta: RequestMeta = {},
  limiters: LoginRateLimiters = createLoginRateLimiters(),
  now = Date.now(),
): Promise<AuthResult> {
  const input = loginSchema.parse(raw)
  const accountKey = `account:${input.email}`
  // The address first: once it is blocked, its attempts must not also use up
  // the account's budget and lock the real owner out.
  await spendLoginAttempt(limiters.perIp, `ip:${meta.ip ?? "unknown"}`, now)
  await spendLoginAttempt(limiters.perAccount, accountKey, now)
  // Made before the lookup, so the first login after a start is equally slow
  // for every address rather than only for unknown ones.
  const unknownHash = await decoyPasswordHash()
  const user = await store.findUserByEmail(input.email)
  const storedHash = await store.getPasswordHash(user?.id ?? NO_USER_ID)
  const matches = await verifyPassword(input.password, storedHash ?? unknownHash)
  if (!user || !storedHash || !matches) {
    throw new AuthError("INVALID_CREDENTIALS", GENERIC_LOGIN_FAILURE, 401)
  }
  await limiters.perAccount.reset(accountKey)
  const memberships = await store.listMembershipsForUser(user.id)
  return issueSession(store, user, memberships, meta, now)
}

/** Logout: server-side revocation. Idempotent — unknown tokens are a no-op. */
export async function logoutUser(
  store: AuthStore,
  rawToken: string | null | undefined,
): Promise<void> {
  if (!rawToken) return
  await store.revokeSessionByTokenHash(hashSessionToken(rawToken))
}

/**
 * Resolve a raw session token to the `Session` contract. Returns null for
 * unknown, expired, or revoked sessions; expiry is enforced here, never by
 * the cookie. Refreshes `last_used_at` (best-effort).
 */
export async function resolveSession(
  store: AuthStore,
  rawToken: string | null | undefined,
  now = Date.now(),
): Promise<Session | null> {
  if (!rawToken || rawToken.length < 16) return null
  const tokenHash = hashSessionToken(rawToken)
  const row = await store.findSessionByTokenHash(tokenHash)
  if (!row) return null
  if (!tokenHashesEqual(row.tokenHash, tokenHash)) return null
  if (row.revokedAt) return null
  if (row.expiresAt.getTime() <= now) return null
  const user = await store.findUserById(row.userId)
  if (!user) return null
  const memberships = await store.listMembershipsForUser(user.id)
  if (!memberships.some((m) => m.workspaceId === row.workspaceId)) return null
  await store.touchSession(row.id).catch(() => undefined)
  return buildSession(user, memberships, row.workspaceId, row.expiresAt)
}

export { devSession }
