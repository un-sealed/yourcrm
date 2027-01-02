import { describe, expect, setDefaultTimeout, spyOn, test } from "bun:test"
import {
  buildSessionCookie,
  clearSessionCookie,
  createLoginRateLimiters,
  createMemoryAuthStore,
  GENERIC_LOGIN_FAILURE,
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  loginUser,
  logoutUser,
  parseSessionCookie,
  resolveSession,
  roleInWorkspace,
  signupUser,
  tokenHashesEqual,
} from "./index"

// Real password hashes are slow on purpose, and much slower on a busy machine.
setDefaultTimeout(60_000)

/** `loginUser()` for accounts without two-step sign-in, where it always ends in a session. */
async function login(...args: Parameters<typeof loginUser>) {
  const result = await loginUser(...args)
  if (result.status !== "signed_in") throw new Error("a code was asked for")
  return result
}

async function seededStore() {
  const store = createMemoryAuthStore()
  const passwordHash = await hashPassword("CorrectHorse123!")
  const created = await store.createUserWithWorkspace({
    email: "ada@unsealed.local",
    name: "Ada",
    passwordHash,
    workspaceName: "Acme",
    workspaceSlug: "acme",
  })
  if (!created) throw new Error("the address is taken")
  return { store, ...created }
}

describe("auth/service login", () => {
  test("login succeeds and returns the Session contract shape", async () => {
    const { store } = await seededStore()
    const result = await login(
      store,
      { email: "ada@unsealed.local", password: "CorrectHorse123!" },
      { ip: "10.0.0.1" },
    )
    expect(result.session.user.email).toBe("ada@unsealed.local")
    expect(result.session.workspaceId).toBe("ws_mem_1")
    expect(result.session.memberships).toHaveLength(1)
    expect(roleInWorkspace(result.session)).toBe("owner")
    expect(result.token.length).toBeGreaterThan(32)
  })

  test("wrong password is rejected with a generic 401", async () => {
    const { store } = await seededStore()
    const err: unknown = await login(
      store,
      { email: "ada@unsealed.local", password: "wrong-password" },
      { ip: "10.0.0.2" },
    ).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(Error)
    expect((err as { code?: string }).code).toBe("INVALID_CREDENTIALS")
    expect((err as { status?: number }).status).toBe(401)
    expect((err as Error).message).toBe(GENERIC_LOGIN_FAILURE)
  })

  test("unknown email yields the identical generic failure", async () => {
    const { store } = await seededStore()
    const wrongPassword: unknown = await login(
      store,
      { email: "ada@unsealed.local", password: "nope" },
      { ip: "10.0.0.3" },
    ).catch((e: unknown) => (e as Error).message)
    const unknownEmail: unknown = await login(
      store,
      { email: "nobody@unsealed.local", password: "nope" },
      { ip: "10.0.0.4" },
    ).catch((e: unknown) => (e as Error).message)
    expect(wrongPassword).toBe(unknownEmail)
    expect(unknownEmail).toBe(GENERIC_LOGIN_FAILURE)
  })

  test("email is normalized (case/whitespace) by schema", async () => {
    const { store } = await seededStore()
    const result = await login(
      store,
      { email: "  ADA@unsealed.local ", password: "CorrectHorse123!" },
      { ip: "10.0.0.5" },
    )
    expect(result.session.user.email).toBe("ada@unsealed.local")
  })

  test("every login mints a fresh token (fixation-safe)", async () => {
    const { store } = await seededStore()
    const first = await login(
      store,
      { email: "ada@unsealed.local", password: "CorrectHorse123!" },
      { ip: "10.0.0.6" },
    )
    const second = await login(
      store,
      { email: "ada@unsealed.local", password: "CorrectHorse123!" },
      { ip: "10.0.0.6" },
    )
    expect(first.token).not.toBe(second.token)
    // Both resolve: rotation issues new tokens, it does not invalidate old ones.
    expect((await resolveSession(store, first.token))?.user.id).toBe(
      (await resolveSession(store, second.token))?.user.id,
    )
  })

  test("login is rate-limited per account", async () => {
    const { store } = await seededStore()
    const limiters = createLoginRateLimiters()
    const now = Date.now()
    for (let i = 0; i < 10; i++) {
      await login(
        store,
        { email: "ada@unsealed.local", password: "wrong" },
        { ip: "10.0.0.7" },
        limiters,
        now + i,
      ).catch(() => undefined)
    }
    const limited: unknown = await login(
      store,
      { email: "ada@unsealed.local", password: "wrong" },
      { ip: "10.0.0.7" },
      limiters,
      now + 11,
    ).catch((e: unknown) => e)
    expect((limited as { code?: string }).code).toBe("RATE_LIMITED")
    expect((limited as { status?: number }).status).toBe(429)
    // The account's window began with the first attempt, 11 ms earlier.
    expect((limited as { retryAfterMs?: number }).retryAfterMs).toBe(10 * 60 * 1000 - 11)
  })

  test("the limit recovers, and a correct password clears earlier mistakes", async () => {
    const { store } = await seededStore()
    const limiters = createLoginRateLimiters()
    const attempt = (password: string, now: number) =>
      login(
        store,
        { email: "ada@unsealed.local", password },
        { ip: "10.0.0.9" },
        limiters,
        now,
      ).then(
        () => "ok",
        (e: unknown) => (e as { code?: string }).code,
      )
    const now = Date.now()
    for (let i = 0; i < 9; i++) await attempt("wrong", now)
    expect(await attempt("CorrectHorse123!", now)).toBe("ok")
    for (let i = 0; i < 10; i++) expect(await attempt("wrong", now)).toBe("INVALID_CREDENTIALS")
    expect(await attempt("CorrectHorse123!", now)).toBe("RATE_LIMITED")
    expect(await attempt("CorrectHorse123!", now + 10 * 60 * 1000)).toBe("ok")
  })

  test("a blocked address does not use up the account's attempts", async () => {
    const { store } = await seededStore()
    const limiters = createLoginRateLimiters()
    const now = Date.now()
    for (let i = 0; i < 30; i++) await limiters.perIp.consume("ip:10.0.0.10", now)
    for (let i = 0; i < 15; i++) {
      await login(
        store,
        { email: "ada@unsealed.local", password: "wrong" },
        { ip: "10.0.0.10" },
        limiters,
        now,
      ).catch(() => undefined)
    }
    const fromElsewhere = await login(
      store,
      { email: "ada@unsealed.local", password: "CorrectHorse123!" },
      { ip: "10.0.0.11" },
      limiters,
      now,
    )
    expect(fromElsewhere.session.user.email).toBe("ada@unsealed.local")
  })

  test("an unknown email costs the same work as a wrong password", async () => {
    const { store, userId } = await seededStore()
    // Counts the expensive and the observable steps instead of timing them:
    // a stopwatch assertion would be flaky on a busy machine.
    const verify = spyOn(Bun.password, "verify")
    const lookups = spyOn(store, "getPasswordHash")
    try {
      const workFor = async (email: string) => {
        verify.mockClear()
        lookups.mockClear()
        await login(store, { email, password: "nope" }, { ip: "10.0.0.12" }).catch(() => null)
        return {
          verifications: verify.mock.calls.length,
          lookups: lookups.mock.calls.length,
          // Same algorithm and cost settings, whatever the salt and digest.
          cost: String(verify.mock.calls[0]?.[1]).split("$").slice(0, 4).join("$"),
        }
      }
      const wrongPassword = await workFor("ada@unsealed.local")
      expect(wrongPassword).toEqual({
        verifications: 1,
        lookups: 1,
        cost: expect.stringMatching(/^\$argon2id\$v=19\$m=\d+,t=\d+,p=\d+$/),
      })
      expect(await workFor("nobody@unsealed.local")).toEqual(wrongPassword)
      expect(lookups.mock.calls[0]?.[0]).not.toBe(userId)
    } finally {
      verify.mockRestore()
      lookups.mockRestore()
    }
  })

  test.each([false, true])(
    "a password that is replaced while it is checked opens nothing (two-step: %p)",
    async (twoStep) => {
      const { store, userId } = await seededStore()
      if (twoStep) {
        await store.startTwoStep(userId, "sealed")
        await store.confirmTwoStep({ userId, sealedSecret: "sealed", step: 1, codeHashes: [] })
      }
      const read = store.getPasswordHash
      store.getPasswordHash = async (id) => {
        const stored = await read(id)
        await store.changePassword({ userId, passwordHash: "another", keepSessionId: "" })
        return stored
      }
      const attempt = loginUser(store, {
        email: "ada@unsealed.local",
        password: "CorrectHorse123!",
      })
      await expect(attempt).rejects.toThrow(GENERIC_LOGIN_FAILURE)
      expect(store.data.sessions.size).toBe(0)
      expect(store.data.tokens).toHaveLength(0)
    },
  )

  test("an account without a password cannot be signed in to", async () => {
    const store = createMemoryAuthStore({
      users: [{ id: "user_sso", email: "sso@unsealed.local", name: "No Password" }],
      memberships: [{ userId: "user_sso", workspaceId: "ws_1", role: "member" }],
    })
    const err: unknown = await login(
      store,
      { email: "sso@unsealed.local", password: "anything" },
      { ip: "10.0.0.13" },
    ).catch((e: unknown) => e)
    expect((err as { code?: string }).code).toBe("INVALID_CREDENTIALS")
  })
})

describe("auth/service resolveSession", () => {
  test("expired sessions are rejected server-side", async () => {
    const store = createMemoryAuthStore()
    const passwordHash = await hashPassword("CorrectHorse123!")
    const person = await store.createUserWithWorkspace({
      email: "ada@unsealed.local",
      name: "Ada",
      passwordHash,
      workspaceName: "Acme",
      workspaceSlug: "acme",
    })
    const token = generateSessionToken()
    if (!person) throw new Error("the address is taken")
    await store.createSession({
      ...person,
      tokenHash: hashSessionToken(token),
      expiresAt: new Date(Date.now() - 1000),
      userAgent: null,
    })
    expect(await resolveSession(store, token)).toBeNull()
  })

  test("revoked sessions are rejected after logout", async () => {
    const { store } = await seededStore()
    const { token } = await login(
      store,
      { email: "ada@unsealed.local", password: "CorrectHorse123!" },
      { ip: "10.0.0.8" },
    )
    expect(await resolveSession(store, token)).not.toBeNull()
    await logoutUser(store, token)
    expect(await resolveSession(store, token)).toBeNull()
  })

  test("logout is idempotent for unknown tokens", async () => {
    const { store } = await seededStore()
    await logoutUser(store, generateSessionToken())
    await logoutUser(store, null)
  })

  test("unknown and malformed tokens resolve to null", async () => {
    const { store } = await seededStore()
    expect(await resolveSession(store, generateSessionToken())).toBeNull()
    expect(await resolveSession(store, null)).toBeNull()
    expect(await resolveSession(store, "short")).toBeNull()
  })

  test("token hashes compare in constant time", () => {
    const token = generateSessionToken()
    const hash = hashSessionToken(token)
    expect(tokenHashesEqual(hash, hashSessionToken(token))).toBe(true)
    expect(tokenHashesEqual(hash, hashSessionToken(generateSessionToken()))).toBe(false)
    expect(tokenHashesEqual(hash, "short")).toBe(false)
  })
})

describe("auth/service signup", () => {
  test("signup creates an owner session and duplicate emails are rejected", async () => {
    const store = createMemoryAuthStore()
    const result = await signupUser(store, {
      name: "Grace",
      email: "grace@unsealed.local",
      password: "Sup3rSecret!!",
    })
    expect(roleInWorkspace(result.session)).toBe("owner")
    expect(result.session.user.email).toBe("grace@unsealed.local")
    const duplicate: unknown = await signupUser(store, {
      name: "Grace",
      email: "grace@unsealed.local",
      password: "Sup3rSecret!!",
    }).catch((e: unknown) => e)
    expect((duplicate as { code?: string }).code).toBe("EMAIL_TAKEN")
  })
})

describe("auth/session shape for permissions", () => {
  test("a viewer session carries role=viewer for server-side denial", async () => {
    const session = {
      user: { id: "user_viewer", email: "viewer@unsealed.local" },
      memberships: [{ workspaceId: "ws_1", role: "viewer" as const }],
      workspaceId: "ws_1",
    }
    // apps/api's authorize() feeds this role into requirePermission(),
    // which denies destructive actions (proven in apps/api middleware tests).
    expect(roleInWorkspace(session)).toBe("viewer")
  })

  test("a stored role we do not know gives no rights, and the other workspace keeps working", async () => {
    const { store, userId } = await seededStore()
    store.listMembershipsForUser = async () => [
      { userId, workspaceId: "ws_broken", role: "superuser" },
      { userId, workspaceId: "ws_fine", role: "member" },
    ]
    const { session } = await login(
      store,
      { email: "ada@unsealed.local", password: "CorrectHorse123!" },
      { ip: "10.0.0.1" },
    )
    expect(session.memberships).toEqual([{ workspaceId: "ws_fine", role: "member" }])
    expect(roleInWorkspace({ ...session, workspaceId: "ws_broken" })).toBe("none")
    expect(roleInWorkspace({ ...session, workspaceId: "ws_fine" })).toBe("member")
  })
})

describe("auth/cookies", () => {
  test("session cookie is httpOnly, Secure, SameSite=Lax", () => {
    const header = buildSessionCookie("raw-token")
    expect(header).toContain("HttpOnly")
    expect(header).toContain("Secure")
    expect(header).toContain("SameSite=Lax")
    expect(header).toContain("Path=/")
    expect(parseSessionCookie(`other=1; ${header.split(";")[0]}`)).toBe("raw-token")
  })

  test("logout clears the cookie and parses empty headers safely", () => {
    expect(clearSessionCookie()).toContain("Max-Age=0")
    expect(parseSessionCookie(null)).toBeNull()
    expect(parseSessionCookie("")).toBeNull()
  })
})
