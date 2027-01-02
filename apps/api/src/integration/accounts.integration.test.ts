import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import {
  AuthError,
  createAccountRateLimiters,
  createAccountService,
  createLoginRateLimiters,
  createSecretBox,
  generateSessionToken,
  hashAccountToken,
  hashPassword,
  hashSessionToken,
  loginUser,
  resolveSession,
  signupUser,
  totpCode,
  totpStepAt,
  type AccountMailMessage,
  type AccountService,
  type AuthStore,
  type JoinedMember,
  type Session,
} from "@unsealed-crm/auth"
import { closeDb, getDb, type Database } from "@unsealed-crm/database"
import {
  createMigratedDatabase,
  TEST_DATABASE_URL,
  type ScratchDatabase,
} from "@unsealed-crm/database/src/integration/scratch-database"
import { createApiWebhooksRepository } from "@unsealed-crm/database/src/repositories/api-webhooks-repository"
import { createWorkspaceSettingsRepository } from "@unsealed-crm/database/src/repositories/settings-repository"
import { closeAccountTokens } from "@unsealed-crm/database/src/schema/accounts"
import { revokeUserSessions, upsertCredential } from "@unsealed-crm/database/src/schema/auth"
import { createAuthStore } from "../lib/auth-store"

/**
 * What may happen only once happens once, also when two requests arrive at
 * the same moment. Only Postgres can show that, so this needs
 * TEST_DATABASE_URL (a server; the test makes and drops its own database).
 */

setDefaultTimeout(120_000)

const PASSWORD = "CorrectHorse123!"
const ROUNDS = 8

describe.skipIf(!TEST_DATABASE_URL)("accounts on Postgres", () => {
  let scratch: ScratchDatabase
  let db: Database
  let store: AuthStore
  let account: AccountService
  const settings = createWorkspaceSettingsRepository()
  const sent: AccountMailMessage[] = []
  const background: Promise<void>[] = []
  const joined: JoinedMember[] = []
  let people = 0

  beforeAll(async () => {
    scratch = await createMigratedDatabase()
    // Another test file may have left a connection open.
    await closeDb()
    db = getDb(scratch.url)
    store = createAuthStore(db)
    account = createAccountService({
      store,
      mail: { delivers: true, send: async (message) => void sent.push(message) },
      secrets: createSecretBox("k".repeat(32)),
      limiters: createAccountRateLimiters(),
      loginLimiters: createLoginRateLimiters(),
      inBackground: (_task, work) => void background.push(work()),
      onJoined: async (member) => void joined.push(member),
      onSessionsEnded: async () => {},
    })
  })
  afterAll(async () => {
    await closeDb()
    await scratch.drop()
  })

  async function signUp(email = `person${(people += 1)}@example.com`) {
    const { token } = await signupUser(store, { email, name: "Ada", password: PASSWORD })
    return { email, token, session: await sessionOf(token) }
  }
  async function sessionOf(token: string): Promise<Session> {
    const session = await resolveSession(store, token)
    if (!session) throw new Error("not signed in")
    return session
  }
  async function tokenFor(kind: AccountMailMessage["kind"]): Promise<string> {
    await Promise.all(background.splice(0))
    const mail = sent
      .splice(0)
      .reverse()
      .find((m) => m.kind === kind)
    if (!mail || !("token" in mail)) throw new Error(`no ${kind} mail was sent`)
    return mail.token
  }
  async function inviteTo(owner: Session, email: string, role = "member", emailed = true) {
    const token = generateSessionToken()
    const row = await settings.createInvite(
      db,
      owner.workspaceId ?? "",
      {
        email,
        role,
        tokenHash: hashSessionToken(token),
        expiresAt: new Date(Date.now() + 60_000),
        emailedAt: emailed ? new Date() : null,
      },
      owner.user.id,
    )
    return { token, id: row.id }
  }
  /** What came of several attempts: "ok", or the code of the error. */
  async function outcomes(attempts: Promise<unknown>[]): Promise<string[]> {
    const results = await Promise.allSettled(attempts)
    return results
      .map((r) => {
        if (r.status === "fulfilled") return r.value === false ? "no" : "ok"
        const { code } = r.reason as { code?: string }
        return code ?? String(r.reason)
      })
      .sort()
  }

  test("of two people with the same invitation link one gets in", async () => {
    const owner = await signUp()
    for (let round = 0; round < ROUNDS; round++) {
      const email = `invited${round}@example.com`
      const { token } = await inviteTo(owner.session, email)
      const accept = (name: string) =>
        account.acceptInvitation({ token, name, password: PASSWORD }, null)
      const codes = await outcomes([accept("One"), accept("Two"), accept("Three")])
      expect(codes.filter((code) => code === "ok")).toHaveLength(1)
      // The others learn that it was used, or that there is an account now.
      for (const code of codes.filter((c) => c !== "ok")) {
        expect(["LINK_USED", "INVITE_NEEDS_SIGN_IN"]).toContain(code)
      }
      const user = await store.findUserByEmail(email)
      expect(await store.listMembershipsForUser(user?.id ?? "")).toHaveLength(1)
    }
  })

  test("a reset link used twice at the same moment sets one password", async () => {
    const { email } = await signUp()
    await account.requestPasswordReset(email)
    const token = await tokenFor("password_reset")
    const codes = await outcomes(
      ["first password", "second password", "third password"].map((password) =>
        account.resetPassword({ token, password }),
      ),
    )
    expect(codes).toEqual(["LINK_USED", "LINK_USED", "ok"])
    expect(
      await outcomes(
        ["first password", "second password", "third password"].map((password) =>
          loginUser(store, { email, password }),
        ),
      ),
    ).toEqual(["INVALID_CREDENTIALS", "INVALID_CREDENTIALS", "ok"])
  })

  test("two requests for a reset at the same moment leave one link that works", async () => {
    const { email } = await signUp()
    await Promise.all([account.requestPasswordReset(email), account.requestPasswordReset(email)])
    await Promise.all(background.splice(0))
    const tokens = sent.splice(0).flatMap((m) => (m.kind === "password_reset" ? [m.token] : []))
    expect(await outcomes(tokens.map((token) => account.checkPasswordReset(token)))).toEqual([
      "LINK_REPLACED",
      "ok",
    ])
  })

  test("one code opens one session, and one setup wins", async () => {
    const { session, email } = await signUp()
    account.welcome(session)
    await account.confirmEmail(await tokenFor("confirm_email"))
    const { secret } = await account.startTwoStep(session, PASSWORD)
    const now = totpStepAt(Date.now())
    const setup = [now, now].map((step) => account.confirmTwoStep(session, totpCode(secret, step)))
    expect((await outcomes(setup)).filter((code) => code === "ok")).toHaveLength(1)

    const challenge = async () => {
      const result = await loginUser(store, { email, password: PASSWORD })
      if (result.status !== "code_needed") throw new Error("no code was asked for")
      return result.challenge
    }
    const challenges = [await challenge(), await challenge(), await challenge()]
    const code = totpCode(secret, now + 1)
    expect(
      await outcomes(challenges.map((c) => account.finishSignIn({ challenge: c, code }))),
    ).toEqual(["WRONG_CODE", "WRONG_CODE", "ok"])
  })

  /** Sets a new password the way a reset does, and waits with the commit until `meanwhile` is under way. */
  async function whilePasswordChanges<T>(userId: string, meanwhile: () => Promise<T>): Promise<T> {
    const passwordHash = await hashPassword("another password")
    let result: Promise<T> | undefined
    await db.transaction(async (tx) => {
      await upsertCredential(tx, userId, passwordHash)
      await revokeUserSessions(tx, userId)
      result = meanwhile()
      await Promise.race([result.catch(() => undefined), Bun.sleep(1_000)])
      await closeAccountTokens(tx, userId)
    })
    return result as Promise<T>
  }
  const usableSessions = (userId: string) =>
    store.listUsableSessions(userId, { now: new Date(), usedAfter: new Date(0) })

  test("no session for the old password is left when it changes during a login", async () => {
    const { email, session } = await signUp()
    const { id } = session.user
    const login = () => outcomes([loginUser(store, { email, password: PASSWORD })])
    expect(await whilePasswordChanges(id, login)).toEqual(["INVALID_CREDENTIALS"])
    expect(await usableSessions(id)).toEqual([])
  })

  test("with two-step sign-in neither a challenge nor a session is left", async () => {
    const { email, session } = await signUp()
    const { id } = session.user
    await store.startTwoStep(id, "sealed")
    await store.confirmTwoStep({ userId: id, sealedSecret: "sealed", step: 1, codeHashes: ["x"] })
    const login = await loginUser(store, { email, password: PASSWORD })
    if (login.status !== "code_needed") throw new Error("no code was asked for")
    const challenge = await store.findAccountToken(hashAccountToken("sign_in", login.challenge))
    if (!challenge) throw new Error("the challenge was not stored")

    // The code was right, and only the session is missing.
    const open = () =>
      store.createProvenSession(
        {
          userId: id,
          workspaceId: null,
          tokenHash: hashSessionToken(generateSessionToken()),
          expiresAt: new Date(Date.now() + 60_000),
          userAgent: null,
        },
        { challengeId: challenge.id },
      )
    expect(await whilePasswordChanges(id, open)).toBeNull()
    expect(await usableSessions(id)).toEqual([])

    await store.changePassword({
      userId: id,
      passwordHash: await hashPassword(PASSWORD),
      keepSessionId: session.sessionId ?? "",
    })
    const again = () => outcomes([loginUser(store, { email, password: PASSWORD })])
    expect(await whilePasswordChanges(id, again)).toEqual(["INVALID_CREDENTIALS"])
    expect(await store.findOpenAccountToken(id, "sign_in")).toBeNull()
  })

  test("two people signing up with one address: one account", async () => {
    const attempt = () =>
      signupUser(store, { email: "twice@example.com", name: "Ada", password: PASSWORD })
    expect(await outcomes([attempt(), attempt()])).toEqual(["EMAIL_TAKEN", "ok"])
  })

  test("an address somebody else took in the meantime is refused", async () => {
    const { session } = await signUp()
    await account.requestEmailChange(session, { email: "wanted@example.com", password: PASSWORD })
    const token = await tokenFor("confirm_new_email")
    await signUp("wanted@example.com")
    await expect(account.confirmEmail(token)).rejects.toMatchObject({ code: "EMAIL_TAKEN" })
  })

  test("two owners who remove each other at the same moment: one stays", async () => {
    for (let round = 0; round < ROUNDS; round++) {
      const first = await signUp()
      const workspaceId = first.session.workspaceId ?? ""
      const second = await signUp()
      const { token } = await inviteTo(first.session, second.email, "owner")
      await account.acceptInvitation({ token }, second.session)
      const members = await settings.listMembers(db, workspaceId, { role: "owner" })
      const [a = "", b = ""] = members.data.map((m) => m.membershipId)
      const attempts =
        round % 2 === 0
          ? [
              settings.updateMemberRole(db, workspaceId, a, "admin"),
              settings.updateMemberRole(db, workspaceId, b, "member"),
            ]
          : [
              settings.deactivateMember(db, workspaceId, a),
              settings.deactivateMember(db, workspaceId, b),
            ]
      expect(await outcomes(attempts)).toEqual(["LAST_OWNER", "ok"])
      expect(await settings.countActiveOwners(db, workspaceId)).toBe(1)
    }
  })

  test("joining counts once, coming back again, and being there already not at all", async () => {
    const owner = await signUp()
    const workspaceId = owner.session.workspaceId ?? ""
    const guest = await signUp()
    const accept = async (role: string) => {
      const { token } = await inviteTo(owner.session, guest.email, role)
      await account.acceptInvitation({ token }, await sessionOf(guest.token))
      return joined.filter((member) => member.workspaceId === workspaceId)
    }
    const member = async () =>
      (await settings.findActiveMemberByUser(db, workspaceId, guest.session.user.id)) ?? null

    expect(await accept("member")).toHaveLength(1)
    const membershipId = (await member())?.membershipId ?? ""
    expect(joined.at(-1)).toMatchObject({ membershipId, userId: guest.session.user.id })
    expect(await accept("admin")).toHaveLength(1)
    expect(await member()).toMatchObject({ role: "member" })

    await settings.deactivateMember(db, workspaceId, membershipId)
    expect(await accept("admin")).toHaveLength(2)
    expect(await member()).toMatchObject({ membershipId, role: "admin" })

    await inviteTo({ ...guest.session, workspaceId }, "friend@example.com")
    const demoted = await settings.updateMemberRole(db, workspaceId, membershipId, "member")
    expect(demoted).toMatchObject({
      member: { role: "member" },
      revokedInvites: [{ email: "friend@example.com" }],
    })
  })

  test("an owner who becomes an admin only takes back invitations to be an owner", async () => {
    const owner = await signUp()
    const workspaceId = owner.session.workspaceId ?? ""
    const second = await signUp()
    const { token } = await inviteTo(owner.session, second.email, "owner")
    await account.acceptInvitation({ token }, second.session)
    await inviteTo(owner.session, "boss@example.com", "owner")
    await inviteTo(owner.session, "helper@example.com", "admin")

    const own = await settings.findActiveMemberByUser(db, workspaceId, owner.session.user.id)
    const demoted = await settings.updateMemberRole(
      db,
      workspaceId,
      own?.membershipId ?? "",
      "admin",
    )
    expect(demoted?.revokedInvites.map((invite) => invite.email)).toEqual(["boss@example.com"])
  })

  test("with a membership end its keys and invitations, and they do not come back", async () => {
    const owner = await signUp()
    const workspaceId = owner.session.workspaceId ?? ""
    const admin = await signUp()
    const { token } = await inviteTo(owner.session, admin.email, "admin")
    await account.acceptInvitation({ token }, admin.session)
    expect((await sessionOf(admin.token)).workspaceId).toBe(workspaceId)

    const keys = createApiWebhooksRepository()
    const keyOf = async (userId: string) => {
      const rawKey = `ucrm_sk_${generateSessionToken()}`
      const key = { name: "CI", role: "admin", scope: "api", keyPrefix: "ucrm_sk" }
      await keys.createApiKey(
        db,
        workspaceId,
        { ...key, rawKey, lastFour: rawKey.slice(-4) },
        userId,
      )
      return rawKey
    }
    const rawKey = await keyOf(admin.session.user.id)
    const own = await inviteTo({ ...admin.session, workspaceId }, "accomplice@example.com", "admin")
    // The mailed invitation confirmed the address of one, nothing that of the other.
    expect(await keys.findApiKeyByRawKey(db, rawKey, new Date())).toMatchObject({
      creatorConfirmed: true,
    })
    const ownersKey = await keyOf(owner.session.user.id)
    expect(await keys.findApiKeyByRawKey(db, ownersKey, new Date())).toMatchObject({
      creatorConfirmed: false,
    })

    const member = await settings.findActiveMemberByUser(db, workspaceId, admin.session.user.id)
    const ended = await settings.deactivateMember(db, workspaceId, member?.membershipId ?? "")
    expect(ended).toMatchObject({
      member: { active: false },
      revokedApiKeys: 1,
      revokedInvites: [{ email: "accomplice@example.com", revokedAt: expect.any(String) }],
    })
    // At once: no workspace any more, though still signed in to their own account.
    expect((await sessionOf(admin.token)).workspaceId).toBeUndefined()

    await settings.reactivateMember(db, workspaceId, member?.membershipId ?? "")
    expect((await sessionOf(admin.token)).workspaceId).toBe(workspaceId)
    expect(await keys.findApiKeyByRawKey(db, rawKey, new Date())).toBeNull()
    await expect(account.checkInvitation(own.token, null)).rejects.toMatchObject({
      code: "INVITE_REVOKED",
    })
  })

  test("coming back with an invitation gives the role of the invitation", async () => {
    const owner = await signUp()
    const workspaceId = owner.session.workspaceId ?? ""
    const person = await signUp()
    const first = await inviteTo(owner.session, person.email, "admin")
    await account.acceptInvitation({ token: first.token }, person.session)
    const member = await settings.findActiveMemberByUser(db, workspaceId, person.session.user.id)
    await settings.deactivateMember(db, workspaceId, member?.membershipId ?? "")
    const second = await inviteTo(owner.session, person.email, "viewer")
    await account.acceptInvitation({ token: second.token }, person.session)
    const session = await sessionOf(person.token)
    expect(session.memberships.find((m) => m.workspaceId === workspaceId)?.role).toBe("viewer")
  })

  test("somebody in no workspace can sign in, and leaves a trace in none", async () => {
    const person = await signUp()
    const other = await signUp()
    const workspaceId = person.session.workspaceId ?? ""
    const invite = await inviteTo(person.session, other.email, "owner")
    await account.acceptInvitation({ token: invite.token }, other.session)
    const own = await settings.findActiveMemberByUser(db, workspaceId, person.session.user.id)
    await settings.deactivateMember(db, workspaceId, own?.membershipId ?? "")
    const login = await loginUser(store, { email: person.email, password: PASSWORD })
    if (login.status !== "signed_in") throw new AuthError("WRONG_CODE", "a code was asked for")
    expect(login.session.workspaceId).toBeUndefined()
    await account.recordSignIn(login.session, {})
    expect((await sessionOf(login.token)).memberships).toEqual([])
  })
})
