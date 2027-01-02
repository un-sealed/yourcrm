import { describe, expect, setDefaultTimeout, test } from "bun:test"
import {
  AuthError,
  createAccountRateLimiters,
  createAccountService,
  createLoginRateLimiters,
  createMemoryAuthStore,
  createSecretBox,
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  loginUser,
  resolveSession,
  SESSION_IDLE_MS,
  signupUser,
  totpCode,
  totpStepAt,
  type AccountMailMessage,
  type JoinedMember,
  type Session,
} from "./index"

// Real password hashes are slow on purpose, and much slower on a busy machine.
setDefaultTimeout(60_000)

const PASSWORD = "CorrectHorse123!"
const META = { ip: "192.0.2.1", userAgent: "Firefox/143.0 (X11; Linux)", requestId: "req-1" }

function setUp(options: { delivers?: boolean; now?: () => number } = {}) {
  const store = createMemoryAuthStore()
  const sent: AccountMailMessage[] = []
  const background: Promise<void>[] = []
  const joined: JoinedMember[] = []
  /** Whose live connections were ended, in order. */
  const disconnected: string[] = []
  const loginLimiters = createLoginRateLimiters()
  const secrets = createSecretBox("k".repeat(32))
  const account = createAccountService({
    store,
    mail: {
      delivers: options.delivers ?? true,
      send: async (message) => void sent.push(message),
    },
    secrets,
    limiters: createAccountRateLimiters(),
    loginLimiters,
    inBackground: (_task, work) => void background.push(work()),
    onJoined: async (member) => void joined.push(member),
    onSessionsEnded: async (userId) => void disconnected.push(userId),
    now: options.now,
  })

  /** Everything mailed since the last call, after the work in the background. */
  async function mails(): Promise<AccountMailMessage[]> {
    await Promise.all(background.splice(0))
    return sent.splice(0)
  }
  async function tokenFor(kind: AccountMailMessage["kind"]): Promise<string> {
    const mail = (await mails()).find((m) => m.kind === kind)
    if (!mail || !("token" in mail)) throw new Error(`no ${kind} mail was sent`)
    return mail.token
  }
  async function signUp(email = "ada@example.com", name = "Ada") {
    const result = await signupUser(store, { email, name, password: PASSWORD }, META)
    return { ...result, session: await sessionOf(result.token) }
  }
  async function sessionOf(token: string): Promise<Session> {
    const session = await resolveSession(store, token)
    if (!session) throw new Error("not signed in")
    return session
  }
  const logIn = (password = PASSWORD, email = "ada@example.com") =>
    loginUser(store, { email, password }, META, loginLimiters)

  const changeEncryptionKey = () => void Object.assign(secrets, createSecretBox("n".repeat(32)))

  return {
    ...{ account, store, mails, tokenFor, signUp, sessionOf, logIn },
    ...{ joined, disconnected, changeEncryptionKey },
  }
}

async function codeOf(attempt: Promise<unknown>): Promise<string> {
  try {
    await attempt
  } catch (err) {
    if (err instanceof AuthError) return err.code
    throw err
  }
  return "no error"
}

describe("auth/account password reset", () => {
  test("sets a new password once, ends every session and says so by mail", async () => {
    const t = setUp()
    const { token: sessionToken, session } = await t.signUp()
    await t.account.requestPasswordReset("ada@example.com", META)
    const token = await t.tokenFor("password_reset")

    expect(await t.account.checkPasswordReset(token)).toEqual({ email: "ada@example.com" })
    await t.account.resetPassword({ token, password: "a new password" })

    expect(await resolveSession(t.store, sessionToken)).toBeNull()
    expect(t.disconnected).toEqual([session.user.id])
    expect(await codeOf(t.logIn())).toBe("INVALID_CREDENTIALS")
    expect((await t.logIn("a new password")).status).toBe("signed_in")
    expect((await t.mails()).map((m) => m.kind)).toEqual(["password_changed"])
    expect(await codeOf(t.account.resetPassword({ token, password: "another one" }))).toBe(
      "LINK_USED",
    )
  })

  test("an unknown address gets the same answer and no mail", async () => {
    const t = setUp()
    await t.signUp()
    expect(await t.account.requestPasswordReset("nobody@example.com", META)).toBeUndefined()
    expect(await t.mails()).toEqual([])
  })

  test("the newest link wins", async () => {
    const t = setUp()
    await t.signUp()
    await t.account.requestPasswordReset("ada@example.com", META)
    const first = await t.tokenFor("password_reset")
    await t.account.requestPasswordReset("ada@example.com", META)
    const second = await t.tokenFor("password_reset")
    expect(await codeOf(t.account.checkPasswordReset(first))).toBe("LINK_REPLACED")
    expect(await codeOf(t.account.resetPassword({ token: first, password: PASSWORD }))).toBe(
      "LINK_REPLACED",
    )
    expect(await codeOf(t.account.checkPasswordReset(second))).toBe("no error")
  })

  test("a link works for one hour and for nothing else", async () => {
    let clock = Date.now()
    const t = setUp({ now: () => clock })
    await t.signUp()
    await t.account.requestPasswordReset("ada@example.com", META)
    const token = await t.tokenFor("password_reset")
    expect(await codeOf(t.account.confirmEmail(token))).toBe("LINK_UNKNOWN")
    expect(await codeOf(t.account.finishSignIn({ challenge: token, code: "123456" }))).toBe(
      "SIGN_IN_AGAIN",
    )
    clock += 60 * 60 * 1000
    expect(await codeOf(t.account.resetPassword({ token, password: PASSWORD }))).toBe(
      "LINK_EXPIRED",
    )
    expect(await codeOf(t.account.checkPasswordReset(generateSessionToken()))).toBe("LINK_UNKNOWN")
  })

  test("five mails an hour for one mailbox, whether or not it has an account", async () => {
    for (const email of ["ada@example.com", "nobody@example.com"]) {
      const t = setUp()
      await t.signUp()
      const answers: string[] = []
      for (let i = 0; i < 6; i++) answers.push(await codeOf(t.account.requestPasswordReset(email)))
      expect(answers).toEqual([...Array<string>(5).fill("no error"), "RATE_LIMITED"])
    }
  })

  test("without mail it says so instead of pretending", async () => {
    const t = setUp({ delivers: false })
    await t.signUp()
    expect(await codeOf(t.account.requestPasswordReset("ada@example.com"))).toBe(
      "MAIL_NOT_CONFIGURED",
    )
  })
})

describe("auth/account change password", () => {
  test("needs the current one, keeps this session and ends the others", async () => {
    const t = setUp()
    const { session, token } = await t.signUp()
    const other = await t.logIn()
    await t.account.requestPasswordReset("ada@example.com", META)
    const reset = await t.tokenFor("password_reset")

    const change = (currentPassword: string, newPassword: string) =>
      t.account.changePassword(session, { currentPassword, newPassword })
    expect(await codeOf(change("wrong", "a new password"))).toBe("WRONG_PASSWORD")
    expect(await codeOf(change(PASSWORD, PASSWORD))).toBe("SAME_PASSWORD")
    expect(t.disconnected).toEqual([])
    await change(PASSWORD, "a new password")
    expect(t.disconnected).toEqual([session.user.id])

    expect(await resolveSession(t.store, token)).not.toBeNull()
    if (other.status !== "signed_in") throw new Error("expected a session")
    expect(await resolveSession(t.store, other.token)).toBeNull()
    expect(await codeOf(t.account.checkPasswordReset(reset))).toBe("LINK_REPLACED")
    expect((await t.mails()).map((m) => m.kind)).toEqual(["password_changed"])
  })

  test("a stolen session cannot guess the password for long", async () => {
    const t = setUp()
    const { session } = await t.signUp()
    const guess = () =>
      codeOf(
        t.account.changePassword(session, { currentPassword: "x", newPassword: "y".repeat(9) }),
      )
    const answers: string[] = []
    for (let i = 0; i < 11; i++) answers.push(await guess())
    expect(answers).toEqual([...Array<string>(10).fill("WRONG_PASSWORD"), "RATE_LIMITED"])
  })
})

describe("auth/account email", () => {
  test("signing up sends a link that confirms the address once", async () => {
    const t = setUp()
    const { session, token: sessionToken } = await t.signUp()
    expect(session.user.emailVerified).toBe(false)
    t.account.welcome(session)
    const token = await t.tokenFor("confirm_email")
    expect(await t.account.checkEmailLink(token)).toEqual({
      email: "ada@example.com",
      change: false,
    })
    expect((await t.sessionOf(sessionToken)).user.emailVerified).toBe(false)
    await t.account.confirmEmail(token)
    expect((await t.sessionOf(sessionToken)).user.emailVerified).toBe(true)
    expect(await codeOf(t.account.confirmEmail(token))).toBe("LINK_USED")
    expect(await codeOf(t.account.resendConfirmation(session))).toBe("EMAIL_ALREADY_VERIFIED")
  })

  test("sending it again has a limit, and is not offered without mail", async () => {
    const t = setUp()
    const { session } = await t.signUp()
    const answers: string[] = []
    for (let i = 0; i < 6; i++) answers.push(await codeOf(t.account.resendConfirmation(session)))
    expect(answers).toEqual([...Array<string>(5).fill("no error"), "RATE_LIMITED"])

    const without = setUp({ delivers: false })
    const person = await without.signUp()
    without.account.welcome(person.session)
    expect(await without.mails()).toEqual([])
    expect(await codeOf(without.account.resendConfirmation(person.session))).toBe(
      "MAIL_NOT_CONFIGURED",
    )
  })

  test("a new address counts when confirmed there, and the old one is told twice", async () => {
    const t = setUp()
    const { session, token: sessionToken } = await t.signUp()
    const input = { email: "ada@new.example", password: PASSWORD }
    expect(await codeOf(t.account.requestEmailChange(session, { ...input, password: "x" }))).toBe(
      "WRONG_PASSWORD",
    )
    expect(
      await codeOf(t.account.requestEmailChange(session, { ...input, email: "ada@example.com" })),
    ).toBe("SAME_EMAIL")
    await t.account.requestEmailChange(session, input)
    const mails = await t.mails()
    expect(mails.map((m) => [m.kind, m.to])).toEqual([
      ["confirm_new_email", "ada@new.example"],
      ["email_change_requested", "ada@example.com"],
    ])
    expect((await t.account.getAccount(session)).pendingEmail).toBe("ada@new.example")
    expect((await t.sessionOf(sessionToken)).user.email).toBe("ada@example.com")

    const token = mails[0] && "token" in mails[0] ? mails[0].token : ""
    expect(await t.account.confirmEmail(token)).toEqual({ email: "ada@new.example", change: true })
    expect((await t.sessionOf(sessionToken)).user).toMatchObject({
      email: "ada@new.example",
      emailVerified: true,
    })
    expect((await t.mails()).map((m) => [m.kind, m.to])).toEqual([
      ["email_changed", "ada@example.com"],
    ])
  })

  test("the old address can stop a change by resetting the password", async () => {
    const t = setUp()
    const { session } = await t.signUp()
    await t.account.requestEmailChange(session, { email: "eve@example.com", password: PASSWORD })
    const change = await t.tokenFor("confirm_new_email")
    await t.account.requestPasswordReset("ada@example.com", META)
    const token = await t.tokenFor("password_reset")
    await t.account.resetPassword({ token, password: "a new password" })
    expect(await codeOf(t.account.confirmEmail(change))).toBe("LINK_REPLACED")
  })

  test("nobody gets an address that somebody else uses", async () => {
    const t = setUp()
    const { session } = await t.signUp()
    await t.signUp("bob@example.com", "Bob")
    expect(
      await codeOf(
        t.account.requestEmailChange(session, { email: "bob@example.com", password: PASSWORD }),
      ),
    ).toBe("EMAIL_TAKEN")
    await t.account.requestEmailChange(session, { email: "late@example.com", password: PASSWORD })
    const token = await t.tokenFor("confirm_new_email")
    await t.signUp("late@example.com", "Late")
    expect(await codeOf(t.account.confirmEmail(token))).toBe("EMAIL_TAKEN")
  })
})

describe("auth/account two-step sign-in", () => {
  async function withTwoStep() {
    let clock = Date.now()
    const t = setUp({ now: () => clock })
    const { session, token } = await t.signUp()
    const user = t.store.data.users.get(session.user.id)
    if (user) user.emailVerifiedAt = new Date()
    const { secret, url } = await t.account.startTwoStep(session, PASSWORD)
    const code = () => totpCode(secret, totpStepAt(clock))
    const { recoveryCodes } = await t.account.confirmTwoStep(session, code())
    await t.mails()
    return {
      ...t,
      ...{ session, token, url, code, recoveryCodes },
      pass: (ms: number) => (clock += ms),
      challenge: async () => {
        const result = await t.logIn()
        if (result.status !== "code_needed") throw new Error("no code was asked for")
        return result.challenge
      },
    }
  }

  test("does not count before a code was typed", async () => {
    const t = setUp()
    const { session } = await t.signUp()
    expect(await codeOf(t.account.startTwoStep(session, PASSWORD))).toBe("EMAIL_NOT_VERIFIED")
    const user = t.store.data.users.get(session.user.id)
    if (user) user.emailVerifiedAt = new Date()
    expect(await codeOf(t.account.startTwoStep(session, "x"))).toBe("WRONG_PASSWORD")
    await t.account.startTwoStep(session, PASSWORD)
    expect((await t.logIn()).status).toBe("signed_in")
    expect(await codeOf(t.account.confirmTwoStep(session, "000000"))).toBe("WRONG_CODE")
    expect((await t.account.getAccount(session)).twoStep.on).toBe(false)
  })

  test("the right password alone opens nothing", async () => {
    const t = await withTwoStep()
    const challenge = await t.challenge()
    expect(await resolveSession(t.store, challenge)).toBeNull()
    expect(t.store.data.sessions.size).toBe(1)
    t.pass(30_000)
    const result = await t.account.finishSignIn({ challenge, code: t.code() }, META)
    expect(await resolveSession(t.store, result.token)).not.toBeNull()
    expect(await codeOf(t.account.finishSignIn({ challenge, code: t.code() }))).toBe(
      "SIGN_IN_AGAIN",
    )
  })

  test("a code works once, also the one that turned it on", async () => {
    const t = await withTwoStep()
    const first = await t.challenge()
    expect(await codeOf(t.account.finishSignIn({ challenge: first, code: t.code() }))).toBe(
      "WRONG_CODE",
    )
    t.pass(30_000)
    await t.account.finishSignIn({ challenge: first, code: t.code() })
    const second = await t.challenge()
    expect(await codeOf(t.account.finishSignIn({ challenge: second, code: t.code() }))).toBe(
      "WRONG_CODE",
    )
  })

  test("each recovery code works once", async () => {
    const t = await withTwoStep()
    const [code = ""] = t.recoveryCodes
    const typed = code.toLowerCase().replaceAll("-", "")
    await t.account.finishSignIn({ challenge: await t.challenge(), code: typed })
    expect((await t.account.getAccount(t.session)).twoStep).toEqual({
      on: true,
      recoveryCodesLeft: 9,
    })
    expect(await codeOf(t.account.finishSignIn({ challenge: await t.challenge(), code }))).toBe(
      "WRONG_CODE",
    )
  })

  test("five tries per password, ten per account", async () => {
    const t = await withTwoStep()
    const attempt = async (challenge: string) =>
      codeOf(t.account.finishSignIn({ challenge, code: "000000" }))
    const first = await t.challenge()
    for (let i = 0; i < 5; i++) expect(await attempt(first)).toBe("WRONG_CODE")
    expect(await attempt(first)).toBe("SIGN_IN_AGAIN")
    const second = await t.challenge()
    for (let i = 0; i < 5; i++) expect(await attempt(second)).toBe("WRONG_CODE")
    t.pass(30_000)
    const third = await t.challenge()
    expect(await codeOf(t.account.finishSignIn({ challenge: third, code: t.code() }))).toBe(
      "RATE_LIMITED",
    )
  })

  test("turning it off and new recovery codes need the password and a code", async () => {
    const t = await withTwoStep()
    const off = (password: string, code: string) =>
      codeOf(t.account.turnOffTwoStep(t.session, { password, code }))
    t.pass(30_000)
    expect(await off("x", t.code())).toBe("WRONG_PASSWORD")
    expect(await off(PASSWORD, "000000")).toBe("WRONG_CODE")
    const renewed = await t.account.renewRecoveryCodes(t.session, {
      password: PASSWORD,
      code: t.code(),
    })
    expect(await off(PASSWORD, t.recoveryCodes[1] ?? "")).toBe("WRONG_CODE")
    expect(await off(PASSWORD, renewed.recoveryCodes[0] ?? "")).toBe("no error")
    expect((await t.logIn()).status).toBe("signed_in")
    expect((await t.mails()).map((m) => m.kind)).toEqual(["two_step_off"])
  })

  test("a password reset does not get around it", async () => {
    const t = await withTwoStep()
    await t.account.requestPasswordReset("ada@example.com", META)
    await t.account.resetPassword({
      token: await t.tokenFor("password_reset"),
      password: "a new password",
    })
    expect((await t.logIn("a new password")).status).toBe("code_needed")
  })

  test("after ENCRYPTION_KEY was changed, recovery codes get in and it can be set up anew", async () => {
    const t = await withTwoStep()
    const [first = "", second = ""] = t.recoveryCodes
    t.pass(30_000)
    t.changeEncryptionKey()
    const challenge = await t.challenge()
    const refusal = await t.account.finishSignIn({ challenge, code: t.code() }).catch((err) => err)
    expect(refusal).toMatchObject({ code: "TWO_STEP_UNAVAILABLE", status: 503 })
    // The person is told what to do, the log what is wrong.
    expect(refusal.message).toContain("Log in with a recovery code")
    expect(String(refusal.cause)).toContain("ENCRYPTION_KEY")
    await t.account.finishSignIn({ challenge, code: first })

    await t.account.turnOffTwoStep(t.session, { password: PASSWORD, code: second })
    const { secret } = await t.account.startTwoStep(t.session, PASSWORD)
    const code = totpCode(secret, totpStepAt(Date.now() + 30_000))
    expect((await t.account.confirmTwoStep(t.session, code)).recoveryCodes).toHaveLength(10)
  })

  test("the secret is not in the store, only sealed", async () => {
    const t = await withTwoStep()
    const secret = new URL(t.url).searchParams.get("secret") ?? "missing"
    const row = await t.store.findTwoStep(t.session.user.id)
    expect(row?.sealedSecret).not.toContain(secret)
  })
})

describe("auth/account sessions", () => {
  test("lists the devices and signs out one or all others", async () => {
    const t = setUp()
    const { session, token } = await t.signUp()
    await t.logIn()
    await t.logIn()
    const list = await t.account.listSessions(session)
    expect(list).toHaveLength(3)
    expect(list.filter((s) => s.current).map((s) => s.id)).toEqual([session.sessionId ?? ""])
    expect(list[0]?.device).toBe("Firefox on Linux")

    const other = list.find((s) => !s.current)?.id ?? ""
    await t.account.signOutSession(session, other)
    expect(await codeOf(t.account.signOutSession(session, other))).toBe("SESSION_NOT_FOUND")
    expect(t.disconnected).toEqual([session.user.id])
    expect(await t.account.signOutOthers(session)).toBe(1)
    expect(t.disconnected).toHaveLength(2)
    // Nobody was signed out, so nobody has to connect again.
    expect(await t.account.signOutOthers(session)).toBe(0)
    expect(t.disconnected).toHaveLength(2)
    expect(await t.account.listSessions(session)).toHaveLength(1)
    expect(await resolveSession(t.store, token)).not.toBeNull()
  })

  test("nobody can sign out somebody else", async () => {
    const t = setUp()
    const ada = await t.signUp()
    const bob = await t.signUp("bob@example.com", "Bob")
    expect(await codeOf(t.account.signOutSession(bob.session, ada.session.sessionId ?? ""))).toBe(
      "SESSION_NOT_FOUND",
    )
    expect(await resolveSession(t.store, ada.token)).not.toBeNull()
  })

  test("a session nobody used for two weeks ends before the thirty days are over", async () => {
    const t = setUp()
    const { token } = await t.signUp()
    const now = Date.now()
    expect(await resolveSession(t.store, token, now + SESSION_IDLE_MS - 60_000)).not.toBeNull()
    for (const row of t.store.data.sessions.values()) row.lastUsedAt = new Date(now)
    expect(await resolveSession(t.store, token, now + SESSION_IDLE_MS + 1)).toBeNull()
  })
})

describe("auth/account workspaces", () => {
  test("switches, creates, and signs in where the person was last", async () => {
    const t = setUp()
    const { session, token } = await t.signUp()
    const home = session.workspaceId ?? ""
    const { workspaceId } = await t.account.createWorkspace(session, "Second")
    expect((await t.sessionOf(token)).workspaceId).toBe(workspaceId)
    expect(
      (await t.account.listWorkspaces(await t.sessionOf(token))).map((w) => [w.name, w.current]),
    ).toEqual([
      ["Ada's workspace", false],
      ["Second", true],
    ])
    const again = await t.logIn()
    expect(again.status === "signed_in" && again.session.workspaceId).toBe(workspaceId)
    await t.account.switchWorkspace(session, home)
    expect((await t.sessionOf(token)).workspaceId).toBe(home)
    expect(await codeOf(t.account.switchWorkspace(session, "ws_other"))).toBe("NOT_A_MEMBER")
  })

  test("somebody removed from a workspace stays signed in, outside of it", async () => {
    const t = setUp()
    const { token } = await t.signUp()
    t.store.data.memberships.splice(0)
    const session = await t.sessionOf(token)
    expect(session.workspaceId).toBeUndefined()
    const again = await t.logIn()
    expect(again.status === "signed_in" && again.session.workspaceId).toBeUndefined()
  })

  test("a role change applies to the next request", async () => {
    const t = setUp()
    const { token } = await t.signUp()
    for (const m of t.store.data.memberships) m.role = "viewer"
    expect((await t.sessionOf(token)).memberships[0]?.role).toBe("viewer")
  })

  test("a workspace where the stored role is unknown is not on offer", async () => {
    const t = setUp()
    const { session, token } = await t.signUp()
    await t.account.createWorkspace(session, "Second")
    const [first] = t.store.data.memberships
    if (first) first.role = "superuser"
    const now = await t.sessionOf(token)
    expect((await t.account.listWorkspaces(now)).map((w) => w.name)).toEqual(["Second"])
    expect(await codeOf(t.account.switchWorkspace(now, first?.workspaceId ?? ""))).toBe(
      "NOT_A_MEMBER",
    )
  })
})

describe("auth/account invitations", () => {
  async function withInvitation(changes: { role?: string; emailed?: boolean } = {}) {
    const t = setUp()
    const owner = await t.signUp("owner@example.com", "Olga")
    const token = generateSessionToken()
    const invite = {
      id: "invite_1",
      workspaceId: owner.session.workspaceId ?? "",
      email: "ada@example.com",
      role: "member",
      expiresAt: new Date(Date.now() + 1000 * 60),
      acceptedAt: null as Date | null,
      revokedAt: null as Date | null,
      inviterName: "Olga",
      invitedBy: owner.session.user.id as string | null,
      tokenHash: hashSessionToken(token),
      emailed: true,
      ...changes,
    }
    t.store.data.invitations.push(invite)
    return { ...t, owner, token, invite }
  }
  const PERSON = { name: "Ada", password: PASSWORD }

  test("a new person gets an account in the workspace, confirmed by the mail", async () => {
    const t = await withInvitation()
    expect(await t.account.checkInvitation(t.token, null)).toMatchObject({
      workspaceName: "Olga's workspace",
      role: "member",
      inviterName: "Olga",
      next: "create_account",
    })
    expect(await codeOf(t.account.acceptInvitation({ token: t.token }, null))).toBe(
      "VALIDATION_ERROR",
    )
    const { signedIn } = await t.account.acceptInvitation({ token: t.token, ...PERSON }, null)
    const session = await t.sessionOf(signedIn?.token ?? "")
    expect(session.workspaceId).toBe(t.invite.workspaceId)
    expect(session.user.emailVerified).toBe(true)
    expect(await t.mails()).toEqual([])
    expect(await codeOf(t.account.acceptInvitation({ token: t.token, ...PERSON }, null))).toBe(
      "LINK_USED",
    )
    expect(t.joined).toMatchObject([{ workspaceId: t.invite.workspaceId, userId: session.user.id }])
  })

  test("somebody who is in the workspace already does not join it again", async () => {
    const t = await withInvitation()
    t.invite.email = "owner@example.com"
    await t.account.acceptInvitation({ token: t.token }, t.owner.session)
    expect(t.joined).toEqual([])
  })

  test("a link that an admin passed on does not prove the address", async () => {
    const t = await withInvitation({ emailed: false })
    const { signedIn } = await t.account.acceptInvitation({ token: t.token, ...PERSON }, null)
    expect((await t.sessionOf(signedIn?.token ?? "")).user.emailVerified).toBe(false)
    expect((await t.mails()).map((m) => m.kind)).toEqual(["confirm_email"])
  })

  test("somebody with an account signs in and joins", async () => {
    const t = await withInvitation()
    const { session, token } = await t.signUp()
    expect((await t.account.checkInvitation(t.token, null)).next).toBe("sign_in")
    expect(await codeOf(t.account.acceptInvitation({ token: t.token, ...PERSON }, null))).toBe(
      "INVITE_NEEDS_SIGN_IN",
    )
    expect((await t.account.checkInvitation(t.token, session)).next).toBe("join")
    await t.account.acceptInvitation({ token: t.token }, session)
    expect((await t.sessionOf(token)).workspaceId).toBe(t.invite.workspaceId)
  })

  test("signed in with another address is a dead end with a sign on it", async () => {
    const t = await withInvitation()
    const { session } = t.owner
    expect(await t.account.checkInvitation(t.token, session)).toMatchObject({
      next: "switch_account",
      signedInAs: "owner@example.com",
      email: "ada@example.com",
    })
    expect(await codeOf(t.account.acceptInvitation({ token: t.token }, session))).toBe(
      "INVITE_WRONG_ACCOUNT",
    )
  })

  test("expired, withdrawn and unknown links say which", async () => {
    const t = await withInvitation()
    const check = () => codeOf(t.account.checkInvitation(t.token, null))
    t.invite.expiresAt = new Date(Date.now() - 1)
    expect(await check()).toBe("LINK_EXPIRED")
    t.invite.revokedAt = new Date()
    expect(await check()).toBe("INVITE_REVOKED")
    expect(await codeOf(t.account.checkInvitation(generateSessionToken(), null))).toBe(
      "LINK_UNKNOWN",
    )
  })

  test("an invitation is worth what its sender may do today", async () => {
    const t = await withInvitation({ role: "owner" })
    const check = () => codeOf(t.account.checkInvitation(t.token, null))
    expect(await check()).toBe("no error")
    for (const role of ["admin", "member"]) {
      for (const m of t.store.data.memberships) m.role = role
      expect(await check()).toBe("INVITE_REVOKED")
    }
    t.invite.role = "viewer"
    for (const m of t.store.data.memberships) m.role = "admin"
    expect(await check()).toBe("no error")
    t.store.data.memberships.splice(0)
    expect(await check()).toBe("INVITE_REVOKED")
  })
})

test("auth/account nothing secret reaches the audit log", async () => {
  const t = setUp()
  const { session } = await t.signUp()
  await t.account.requestPasswordReset("ada@example.com", META)
  const token = await t.tokenFor("password_reset")
  const hash = await hashPassword("x")
  await t.account.resetPassword({ token, password: "a new password" })
  await t.account.signOutOthers(session)
  const text = JSON.stringify(t.store.data.changes)
  expect(text).toContain("account.password_reset")
  for (const secret of [token, "a new password", hash.slice(0, 10)]) {
    expect(text).not.toContain(secret)
  }
})
