import { createHash } from "node:crypto"
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import {
  captureEvents,
  expectDenied,
  makeServiceContext,
  type CapturedEvents,
} from "@unsealed-crm/testing"
import {
  createWorkspaceSettingsService,
  WorkspaceInviteConflictError,
  WorkspaceMemberConflictError,
} from "./service"
import type {
  SettingsAuditInput,
  WorkspaceInviteRecord,
  WorkspaceMemberRecord,
  WorkspaceSettingsRecord,
  WorkspaceSettingsServiceDeps,
} from "./types"

const WS = "11111111-1111-4111-8111-111111111111"
const OWNER_USER = "22222222-2222-4222-8222-222222222222"
const OWNER_2_USER = "22222222-2222-4222-8222-000000000002"
const ADMIN_USER = "33333333-3333-4333-8333-333333333333"
const MEMBER_USER = "44444444-4444-4444-8444-444444444444"

const NOW = new Date("2026-03-01T12:00:00.000Z")

type Fake = {
  deps: WorkspaceSettingsServiceDeps
  audits: SettingsAuditInput[]
  members: Map<string, WorkspaceMemberRecord>
  /** What the store actually persisted for each invite (hash, never raw). */
  tokenHashes: Map<string, string>
  issuedTokens: string[]
  /** What the mail port was asked to send. */
  mailed: { to: string; token: string; workspaceName: string; inviterName: string | null }[]
  /** Who was disconnected. */
  accessEnded: string[]
}

/**
 * In-memory store satisfying the real ports, so the service under test is
 * the production one. The token port mirrors `@unsealed-crm/auth` (a random
 * value + SHA-256) without importing it: `@unsealed-crm/crm` does not depend on
 * the auth package, which is exactly why tokens are injected.
 */
function makeFake(
  options: { secondOwner?: boolean; mail?: "works" | "fails" | "off"; ownersVanish?: boolean } = {},
): Fake {
  const audits: SettingsAuditInput[] = []
  const tokenHashes = new Map<string, string>()
  const issuedTokens: string[] = []
  const mailed: Fake["mailed"] = []
  const accessEnded: string[] = []
  /** What Postgres says when the other owner went in the same moment. */
  const refuseLastOwner = () => {
    if (options.ownersVanish)
      throw Object.assign(new Error("no owner left"), { code: "LAST_OWNER" })
  }
  let workspace: WorkspaceSettingsRecord = {
    id: WS,
    name: "Acme",
    slug: "acme",
    timezone: "UTC",
    currency: "USD",
    dateFormat: "YYYY-MM-DD",
    logoUrl: null,
    brandColor: null,
    supportEmail: null,
    recordVisibility: "own",
    updatedAt: NOW.toISOString(),
  }
  const members = new Map<string, WorkspaceMemberRecord>()
  const seed = (
    membershipId: string,
    userId: string,
    role: string,
    active = true,
  ): WorkspaceMemberRecord => ({
    membershipId,
    userId,
    email: `${userId}@example.com`,
    name: null,
    role,
    active,
    joinedAt: NOW.toISOString(),
    lastLoginAt: null,
  })
  members.set("mem-owner", seed("mem-owner", OWNER_USER, "owner"))
  members.set("mem-admin", seed("mem-admin", ADMIN_USER, "admin"))
  members.set("mem-member", seed("mem-member", MEMBER_USER, "member"))
  if (options.secondOwner) {
    members.set("mem-owner-2", seed("mem-owner-2", OWNER_2_USER, "owner"))
  }
  const invites = new Map<string, WorkspaceInviteRecord>()
  const withdrawInvitesOf = (userId: string, forRole?: string) => {
    const open = [...invites.values()].filter(
      (invite) =>
        invite.invitedBy === userId &&
        (forRole === undefined || invite.role === forRole) &&
        !invite.acceptedAt &&
        !invite.revokedAt,
    )
    const withdrawn = open.map((invite) => ({ ...invite, revokedAt: NOW.toISOString() }))
    for (const invite of withdrawn) invites.set(invite.id, invite)
    return withdrawn
  }
  let inviteSeq = 0
  let tokenSeq = 0

  const deps: WorkspaceSettingsServiceDeps = {
    now: () => NOW,
    tokens: {
      generate: () => {
        tokenSeq += 1
        const token = `raw-token-${tokenSeq}-${"a".repeat(32)}`
        issuedTokens.push(token)
        return token
      },
      hash: (token) => createHash("sha256").update(token, "utf8").digest("hex"),
    },
    inviteMail: {
      delivers: (options.mail ?? "off") !== "off",
      send: async ({ to, token, workspaceName, inviterName }) => {
        if (options.mail === "fails") throw new Error("the mail server did not answer")
        mailed.push({ to, token, workspaceName, inviterName })
      },
    },
    onAccessEnded: async (_workspaceId, userId) => void accessEnded.push(userId),
    audit: async (input) => {
      audits.push(input)
    },
    store: {
      getWorkspace: async (workspaceId) => (workspaceId === WS ? workspace : null),
      updateWorkspace: async (workspaceId, patch) => {
        if (workspaceId !== WS) return null
        workspace = { ...workspace, ...patch, updatedAt: NOW.toISOString() }
        return workspace
      },
      listMembers: async (_workspaceId, query) => ({
        data: [...members.values()].filter((m) =>
          query.status === undefined ? true : (query.status === "active") === m.active,
        ),
        pagination: { nextCursor: null, limit: query.limit ?? 25 },
      }),
      findMember: async (_workspaceId, membershipId) => members.get(membershipId) ?? null,
      countActiveOwners: async () =>
        [...members.values()].filter((m) => m.role === "owner" && m.active).length,
      findActiveMemberByUser: async (_workspaceId, userId) =>
        [...members.values()].find((m) => m.userId === userId && m.active) ?? null,
      isActiveMemberEmail: async (_workspaceId, email) =>
        [...members.values()].some((m) => m.email === email && m.active),
      updateMemberRole: async (_workspaceId, membershipId, role) => {
        refuseLastOwner()
        const current = members.get(membershipId)
        if (!current) return null
        const member = { ...current, role }
        members.set(membershipId, member)
        if (role === "owner") return { member, revokedInvites: [] }
        const tooHigh = role === "admin" ? "owner" : undefined
        return { member, revokedInvites: withdrawInvitesOf(member.userId, tooHigh) }
      },
      deactivateMember: async (_workspaceId, membershipId) => {
        refuseLastOwner()
        const current = members.get(membershipId)
        if (!current) return null
        const member = { ...current, active: false }
        members.set(membershipId, member)
        return { member, revokedApiKeys: 2, revokedInvites: withdrawInvitesOf(member.userId) }
      },
      reactivateMember: async (_workspaceId, membershipId) => {
        const current = members.get(membershipId)
        if (!current) return null
        const next = { ...current, active: true }
        members.set(membershipId, next)
        return next
      },
      listInvites: async (_workspaceId, query) => ({
        data: [...invites.values()].filter((invite) =>
          query.state === "all" ? true : invite.acceptedAt === null && invite.revokedAt === null,
        ),
        pagination: { nextCursor: null, limit: query.limit ?? 25 },
      }),
      findInvite: async (_workspaceId, id) => invites.get(id) ?? null,
      findPendingInviteByEmail: async (_workspaceId, email) =>
        [...invites.values()].find(
          (invite) =>
            invite.email === email.toLowerCase() &&
            invite.acceptedAt === null &&
            invite.revokedAt === null,
        ) ?? null,
      createInvite: async (workspaceId, input) => {
        inviteSeq += 1
        const id = `invite-${inviteSeq}`
        const record: WorkspaceInviteRecord = {
          id,
          workspaceId,
          email: input.email,
          role: input.role,
          expiresAt: input.expiresAt.toISOString(),
          acceptedAt: null,
          revokedAt: null,
          invitedBy: input.invitedBy ?? null,
          emailedAt: input.emailedAt?.toISOString() ?? null,
          createdAt: NOW.toISOString(),
        }
        invites.set(id, record)
        tokenHashes.set(id, input.tokenHash)
        return record
      },
      markInviteNotEmailed: async (_workspaceId, id, tokenHash) => {
        const current = invites.get(id)
        if (current && tokenHashes.get(id) === tokenHash) {
          invites.set(id, { ...current, emailedAt: null })
        }
      },
      rotateInviteToken: async (_workspaceId, id, tokenHash, expiresAt, _actor, emailedAt) => {
        const current = invites.get(id)
        if (!current || current.revokedAt !== null || current.acceptedAt !== null) return null
        const next = {
          ...current,
          expiresAt: expiresAt.toISOString(),
          emailedAt: emailedAt?.toISOString() ?? null,
        }
        invites.set(id, next)
        tokenHashes.set(id, tokenHash)
        return next
      },
      revokeInvite: async (_workspaceId, id) => {
        const current = invites.get(id)
        if (!current || current.revokedAt !== null) return null
        const next = { ...current, revokedAt: NOW.toISOString() }
        invites.set(id, next)
        return next
      },
    },
  }
  return { deps, audits, members, tokenHashes, issuedTokens, mailed, accessEnded }
}

function ctxFor(role: string, actorId: string) {
  return makeServiceContext({ workspaceId: WS, actorId, role })
}

describe("settings/workspace-profile", () => {
  let fake: Fake

  beforeEach(() => {
    fake = makeFake()
  })

  test("an admin reads and updates the workspace profile", async () => {
    const service = createWorkspaceSettingsService(fake.deps)
    const ctx = ctxFor("admin", ADMIN_USER)
    expect((await service.getWorkspace(ctx)).name).toBe("Acme")
    const updated = await service.updateWorkspace(ctx, {
      name: "Acme Inc",
      timezone: "Europe/Berlin",
      currency: "eur",
      dateFormat: "DD/MM/YYYY",
      brandColor: "#0055ff",
    })
    expect(updated.name).toBe("Acme Inc")
    expect(updated.currency).toBe("EUR")
    expect(updated.timezone).toBe("Europe/Berlin")
  })

  test("refuses a time zone nobody knows: the calendar computes with it", async () => {
    const service = createWorkspaceSettingsService(fake.deps)
    const ctx = ctxFor("admin", ADMIN_USER)
    for (const timezone of ["Mars/Olympus", "Etc/Unknown", ""]) {
      await expect(service.updateWorkspace(ctx, { timezone })).rejects.toThrow()
    }
    expect(fake.audits).toHaveLength(0)
  })

  test("the update writes one audit row with before AND after", async () => {
    const service = createWorkspaceSettingsService(fake.deps)
    await service.updateWorkspace(ctxFor("admin", ADMIN_USER), { name: "Acme Inc" })
    expect(fake.audits).toHaveLength(1)
    const row = fake.audits[0]
    expect(row?.action).toBe("settings.update")
    expect(row?.object).toBe("workspace_settings")
    expect(row?.recordId).toBe(WS)
    expect((row?.before as WorkspaceSettingsRecord).name).toBe("Acme")
    expect((row?.after as WorkspaceSettingsRecord).name).toBe("Acme Inc")
  })

  test("members and viewers can read the workspace profile but never write it", async () => {
    const service = createWorkspaceSettingsService(fake.deps)
    // Reading drives name/timezone/currency rendering for everyone.
    expect((await service.getWorkspace(ctxFor("member", MEMBER_USER))).name).toBe("Acme")
    expect((await service.getWorkspace(ctxFor("viewer", MEMBER_USER))).name).toBe("Acme")
    await expectDenied(() => service.updateWorkspace(ctxFor("member", MEMBER_USER), { name: "x" }))
    await expectDenied(() => service.updateWorkspace(ctxFor("viewer", MEMBER_USER), { name: "x" }))
    expect(fake.audits).toHaveLength(0)
  })

  test("members and viewers cannot see or manage members or invites", async () => {
    const service = createWorkspaceSettingsService(fake.deps)
    for (const role of ["member", "viewer"] as const) {
      const ctx = ctxFor(role, MEMBER_USER)
      await expectDenied(() => service.listMembers(ctx, {}))
      await expectDenied(() => service.listInvites(ctx, {}))
      await expectDenied(() => service.changeMemberRole(ctx, "mem-member", { role: "admin" }))
    }
    expect(fake.audits).toHaveLength(0)
  })

  test("invalid settings are rejected before anything is written", async () => {
    const service = createWorkspaceSettingsService(fake.deps)
    const ctx = ctxFor("owner", OWNER_USER)
    await expect(service.updateWorkspace(ctx, { currency: "euro" })).rejects.toThrow()
    await expect(service.updateWorkspace(ctx, { brandColor: "blue" })).rejects.toThrow()
    await expect(service.updateWorkspace(ctx, {})).rejects.toThrow()
    expect(fake.audits).toHaveLength(0)
  })
})

describe("settings/members/privilege-escalation", () => {
  let fake: Fake

  beforeEach(() => {
    fake = makeFake({ secondOwner: true })
  })

  test("ESCALATION 1: an admin cannot raise their own role", async () => {
    const service = createWorkspaceSettingsService(fake.deps)
    const denial = await expectDenied(() =>
      service.changeMemberRole(ctxFor("admin", ADMIN_USER), "mem-admin", { role: "owner" }),
    )
    expect(denial.message).toContain("your own role")
    expect(fake.members.get("mem-admin")?.role).toBe("admin")
    expect(fake.audits).toHaveLength(0)
  })

  test("ESCALATION 2: an admin cannot change an owner's role", async () => {
    const service = createWorkspaceSettingsService(fake.deps)
    const denial = await expectDenied(() =>
      service.changeMemberRole(ctxFor("admin", ADMIN_USER), "mem-owner", { role: "member" }),
    )
    expect(denial.message).toContain("Only an owner")
    expect(fake.members.get("mem-owner")?.role).toBe("owner")
    expect(fake.audits).toHaveLength(0)
  })

  test("ESCALATION 3: the last owner cannot be demoted or deactivated", async () => {
    const single = makeFake()
    const service = createWorkspaceSettingsService(single.deps)
    const ctx = ctxFor("owner", OWNER_2_USER)
    const demote = await expectDenied(() =>
      service.changeMemberRole(ctx, "mem-owner", { role: "admin" }),
    )
    expect(demote.message).toContain("last owner")
    const deactivate = await expectDenied(() => service.setMemberActive(ctx, "mem-owner", false))
    expect(deactivate.message).toContain("last owner")
    expect(single.members.get("mem-owner")?.role).toBe("owner")
    expect(single.members.get("mem-owner")?.active).toBe(true)
    expect(single.audits).toHaveLength(0)
  })

  test("an admin cannot promote anybody to owner", async () => {
    const service = createWorkspaceSettingsService(fake.deps)
    await expectDenied(() =>
      service.changeMemberRole(ctxFor("admin", ADMIN_USER), "mem-member", { role: "owner" }),
    )
    expect(fake.members.get("mem-member")?.role).toBe("member")
  })

  test("a member cannot manage members at all", async () => {
    const service = createWorkspaceSettingsService(fake.deps)
    const ctx = ctxFor("member", MEMBER_USER)
    await expectDenied(() => service.listMembers(ctx, {}))
    await expectDenied(() => service.changeMemberRole(ctx, "mem-member", { role: "admin" }))
    await expectDenied(() => service.setMemberActive(ctx, "mem-admin", false))
    expect(fake.audits).toHaveLength(0)
  })

  test("a legitimate promotion succeeds and is audited", async () => {
    const service = createWorkspaceSettingsService(fake.deps)
    const updated = await service.changeMemberRole(ctxFor("owner", OWNER_USER), "mem-member", {
      role: "admin",
    })
    expect(updated.role).toBe("admin")
    expect(fake.audits).toHaveLength(1)
    expect(fake.audits[0]?.action).toBe("membership.role_changed")
    expect(fake.audits[0]?.before).toEqual({ role: "member" })
    expect(fake.audits[0]?.after).toEqual({ role: "admin" })
  })

  test("deactivation is a soft delete and is audited", async () => {
    const service = createWorkspaceSettingsService(fake.deps)
    const ctx = ctxFor("owner", OWNER_USER)
    const off = await service.setMemberActive(ctx, "mem-member", false)
    expect(off.active).toBe(false)
    const on = await service.setMemberActive(ctx, "mem-member", true)
    expect(on.active).toBe(true)
    expect(fake.audits.map((a) => a.action)).toEqual([
      "membership.deactivated",
      "membership.reactivated",
    ])
    // Live connections are closed, and the log says what ended with the membership.
    expect(fake.accessEnded).toEqual([MEMBER_USER])
    expect(fake.audits[0]?.after).toEqual({ active: false, revokedApiKeys: 2, revokedInvites: 0 })
  })

  test("the log says how many invitations ended with somebody's rights", async () => {
    const service = createWorkspaceSettingsService(fake.deps)
    const owner = ctxFor("owner", OWNER_USER)
    const inviteAsAdmin = (email: string) =>
      service.invite(ctxFor("admin", ADMIN_USER), { email, role: "member" })
    await inviteAsAdmin("a@example.com")
    await service.changeMemberRole(owner, "mem-admin", { role: "member" })
    await service.changeMemberRole(owner, "mem-admin", { role: "admin" })
    await inviteAsAdmin("b@example.com")
    await inviteAsAdmin("c@example.com")
    await service.setMemberActive(owner, "mem-admin", false)
    const changes = fake.audits.filter((audit) => audit.object === "membership")
    expect(changes.map((audit) => audit.after)).toEqual([
      { role: "member", revokedInvites: 1 },
      { role: "admin" },
      { active: false, revokedApiKeys: 2, revokedInvites: 2 },
    ])
  })

  test("everybody may leave, except the last owner", async () => {
    fake = makeFake()
    const service = createWorkspaceSettingsService(fake.deps)
    await service.leave(ctxFor("member", MEMBER_USER))
    expect(fake.members.get("mem-member")?.active).toBe(false)
    expect(fake.accessEnded).toEqual([MEMBER_USER])
    expect(fake.audits.map((a) => a.action)).toEqual(["membership.left"])
    const denied = await expectDenied(() => service.leave(ctxFor("owner", OWNER_USER)))
    expect(denied.message).toContain("last owner")
    expect(fake.members.get("mem-owner")?.active).toBe(true)
    await expect(service.leave(ctxFor("member", MEMBER_USER))).rejects.toMatchObject({
      code: "NOT_FOUND",
    })
  })

  test("two owners who go at the same moment: the store refuses the second", async () => {
    fake = makeFake({ secondOwner: true, ownersVanish: true })
    const service = createWorkspaceSettingsService(fake.deps)
    const owner = ctxFor("owner", OWNER_USER)
    for (const change of [
      () => service.changeMemberRole(owner, "mem-owner-2", { role: "admin" }),
      () => service.setMemberActive(owner, "mem-owner-2", false),
      () => service.leave(owner),
    ]) {
      expect((await expectDenied(change)).message).toContain("last owner")
    }
    expect(fake.audits).toHaveLength(0)
    expect(fake.accessEnded).toHaveLength(0)
  })

  test("an unknown membership is a 404, not a silent no-op", async () => {
    const service = createWorkspaceSettingsService(fake.deps)
    await expect(
      service.changeMemberRole(ctxFor("owner", OWNER_USER), "nope", { role: "admin" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" })
  })
})

describe("settings/invites", () => {
  let fake: Fake

  beforeEach(() => {
    fake = makeFake()
  })

  /** Without mail the admin gets the link, so there is a token. */
  function tokenOf(issued: { token: string | null }): string {
    if (issued.token === null) throw new Error("the link was not handed out")
    return issued.token
  }

  test("with mail the link goes to the person and to nobody else", async () => {
    fake = makeFake({ mail: "works" })
    const service = createWorkspaceSettingsService(fake.deps)
    const ctx = ctxFor("admin", ADMIN_USER)
    const issued = await service.invite(ctx, { email: "a@example.com", role: "member" })
    expect(issued).toMatchObject({ delivery: "email", emailFailed: false, token: null })
    expect(issued.invite.emailedAt).toBe(NOW.toISOString())
    expect(fake.mailed).toEqual([
      {
        to: "a@example.com",
        token: fake.issuedTokens[0] ?? "",
        workspaceName: "Acme",
        inviterName: null,
      },
    ])
    expect(JSON.stringify(issued)).not.toContain(fake.issuedTokens[0] ?? "")
    await service.resendInvite(ctx, issued.invite.id)
    expect(fake.mailed.map((m) => m.token)).toEqual(fake.issuedTokens)
  })

  test("when the email fails the admin gets a link that no longer proves the address", async () => {
    fake = makeFake({ mail: "fails" })
    const service = createWorkspaceSettingsService(fake.deps)
    const ctx = ctxFor("admin", ADMIN_USER)
    const issued = await service.invite(ctx, { email: "a@example.com", role: "member" })
    expect(issued).toMatchObject({ delivery: "link", emailFailed: true })
    expect(tokenOf(issued)).toBe(fake.issuedTokens[0] ?? "")
    expect((await service.listInvites(ctx, {})).data[0]?.emailedAt).toBeNull()
  })

  test("somebody who is in the workspace already cannot be invited again", async () => {
    const service = createWorkspaceSettingsService(fake.deps)
    await expect(
      service.invite(ctxFor("owner", OWNER_USER), {
        email: `${MEMBER_USER}@example.com`,
        role: "admin",
      }),
    ).rejects.toBeInstanceOf(WorkspaceMemberConflictError)
    expect(fake.issuedTokens).toHaveLength(0)
  })

  test("an invite stores a HASH and returns the raw token exactly once", async () => {
    const service = createWorkspaceSettingsService(fake.deps)
    const { invite, ...issued } = await service.invite(ctxFor("owner", OWNER_USER), {
      email: "New.Person@Example.com",
      role: "member",
    })
    const token = tokenOf(issued)
    expect(token).toBe(fake.issuedTokens[0] ?? "")
    const stored = fake.tokenHashes.get(invite.id)
    expect(stored).toBeDefined()
    expect(stored).not.toBe(token)
    expect(stored).toBe(createHash("sha256").update(token, "utf8").digest("hex"))
    expect(stored).toHaveLength(64)
    // The returned record has nowhere to put a token, raw or hashed.
    expect(Object.keys(invite)).not.toContain("tokenHash")
    expect(JSON.stringify(invite)).not.toContain(token)
    expect(invite.email).toBe("new.person@example.com")
  })

  test("an invite expires (default 7 days from the injected clock)", async () => {
    const service = createWorkspaceSettingsService(fake.deps)
    const { invite } = await service.invite(ctxFor("owner", OWNER_USER), {
      email: "a@example.com",
      role: "member",
    })
    expect(new Date(invite.expiresAt).getTime()).toBe(NOW.getTime() + 7 * 24 * 60 * 60 * 1000)
  })

  test("the audit row for an invite never carries the token", async () => {
    const service = createWorkspaceSettingsService(fake.deps)
    const token = tokenOf(
      await service.invite(ctxFor("owner", OWNER_USER), {
        email: "a@example.com",
        role: "member",
      }),
    )
    expect(fake.audits).toHaveLength(1)
    expect(fake.audits[0]?.action).toBe("invite.created")
    expect(JSON.stringify(fake.audits[0])).not.toContain(token)
  })

  test("resend rotates the hash so the previous link dies", async () => {
    const service = createWorkspaceSettingsService(fake.deps)
    const ctx = ctxFor("owner", OWNER_USER)
    const first = await service.invite(ctx, { email: "a@example.com", role: "member" })
    const firstHash = fake.tokenHashes.get(first.invite.id)
    const second = await service.resendInvite(ctx, first.invite.id)
    expect(second.token).not.toBe(first.token)
    expect(fake.tokenHashes.get(first.invite.id)).not.toBe(firstHash)
    expect(fake.audits.map((a) => a.action)).toEqual(["invite.created", "invite.resent"])
  })

  test("a duplicate pending invite is a conflict, not a second credential", async () => {
    const service = createWorkspaceSettingsService(fake.deps)
    const ctx = ctxFor("owner", OWNER_USER)
    await service.invite(ctx, { email: "a@example.com", role: "member" })
    await expect(
      service.invite(ctx, { email: "A@Example.com", role: "member" }),
    ).rejects.toBeInstanceOf(WorkspaceInviteConflictError)
  })

  test("revoking kills the invite and is audited", async () => {
    const service = createWorkspaceSettingsService(fake.deps)
    const ctx = ctxFor("owner", OWNER_USER)
    const { invite } = await service.invite(ctx, { email: "a@example.com", role: "member" })
    const revoked = await service.revokeInvite(ctx, invite.id)
    expect(revoked.revokedAt).not.toBeNull()
    const pending = await service.listInvites(ctx, {})
    expect(pending.data).toHaveLength(0)
    expect(fake.audits.map((a) => a.action)).toEqual(["invite.created", "invite.revoked"])
  })

  test("an admin cannot invite an owner, and a member cannot invite at all", async () => {
    const service = createWorkspaceSettingsService(fake.deps)
    await expectDenied(() =>
      service.invite(ctxFor("admin", ADMIN_USER), { email: "a@example.com", role: "owner" }),
    )
    await expectDenied(() =>
      service.invite(ctxFor("member", MEMBER_USER), { email: "a@example.com", role: "member" }),
    )
    expect(fake.audits).toHaveLength(0)
  })
})

describe("settings/events", () => {
  let fake: Fake
  let events: CapturedEvents

  beforeEach(() => {
    fake = makeFake()
    events = captureEvents()
  })

  afterEach(() => {
    events.release()
  })

  const names = () => events.events.map((e) => e.event)

  test("no invite event carries the token or its hash, whatever happens to the invite", async () => {
    const service = createWorkspaceSettingsService(fake.deps)
    const ctx = ctxFor("owner", OWNER_USER)
    const { invite } = await service.invite(ctx, { email: "New@Example.com", role: "member" })
    const hashes = [fake.tokenHashes.get(invite.id)]
    await service.resendInvite(ctx, invite.id)
    hashes.push(fake.tokenHashes.get(invite.id))
    await service.revokeInvite(ctx, invite.id)

    // Sending it again is the same invitation, so it is not news.
    expect(names()).toEqual(["user.invited", "user.invite_revoked"])
    expect(events.events[0]).toMatchObject({
      workspaceId: WS,
      actorId: OWNER_USER,
      entityType: "workspace_invite",
      entityId: invite.id,
      correlationId: ctx.correlationId,
      after: { id: invite.id, email: "new@example.com", role: "member", revokedAt: null },
    })
    expect(events.events[1]).toMatchObject({
      before: { revokedAt: null },
      after: { revokedAt: NOW.toISOString() },
    })

    const sent = JSON.stringify(events.events)
    expect(fake.issuedTokens).toHaveLength(2)
    expect(hashes.every((hash) => hash !== undefined)).toBe(true)
    for (const secret of [...fake.issuedTokens, ...hashes]) expect(sent).not.toContain(secret ?? "")
    expect(sent.toLowerCase()).not.toContain("token")
  })

  test("a new role, and losing or getting back access, name the member", async () => {
    const service = createWorkspaceSettingsService(fake.deps)
    const ctx = ctxFor("owner", OWNER_USER)
    const member = [...fake.members.values()].find((m) => m.userId === MEMBER_USER)
    const id = member?.membershipId ?? ""
    await service.changeMemberRole(ctx, id, { role: "viewer" })
    await service.setMemberActive(ctx, id, false)
    await service.setMemberActive(ctx, id, true)
    expect(names()).toEqual(["role.updated", "user.deactivated", "user.activated"])
    expect(events.events[0]).toMatchObject({
      entityType: "membership",
      entityId: id,
      before: { role: "member" },
      after: { role: "viewer", userId: MEMBER_USER },
    })
    expect(events.events[1]).toMatchObject({ before: { active: true }, after: { active: false } })
  })

  test("somebody who leaves is announced like one who was removed, by themselves", async () => {
    const service = createWorkspaceSettingsService(fake.deps)
    await service.leave(ctxFor("member", MEMBER_USER))
    expect(names()).toEqual(["user.deactivated"])
    expect(events.events[0]).toMatchObject({
      actorId: MEMBER_USER,
      entityId: "mem-member",
      before: { active: true },
      after: { active: false, userId: MEMBER_USER },
    })
  })

  test("invitations that end with the rights of their sender are announced too", async () => {
    const service = createWorkspaceSettingsService(fake.deps)
    const owner = ctxFor("owner", OWNER_USER)
    const inviteAsAdmin = (email: string) =>
      service.invite(ctxFor("admin", ADMIN_USER), { email, role: "member" })
    await inviteAsAdmin("a@example.com")
    await service.changeMemberRole(owner, "mem-admin", { role: "member" })
    await service.changeMemberRole(owner, "mem-admin", { role: "admin" })
    await inviteAsAdmin("b@example.com")
    await service.setMemberActive(owner, "mem-admin", false)
    expect(names()).toEqual([
      ...["user.invited", "role.updated", "user.invite_revoked", "role.updated"],
      ...["user.invited", "user.deactivated", "user.invite_revoked"],
    ])
    expect(events.events.at(-1)).toMatchObject({
      actorId: OWNER_USER,
      before: { email: "b@example.com", revokedAt: null },
      after: { email: "b@example.com", revokedAt: NOW.toISOString() },
    })
  })

  test("a changed workspace setting carries the settings before and after", async () => {
    const service = createWorkspaceSettingsService(fake.deps)
    await service.updateWorkspace(ctxFor("admin", ADMIN_USER), { name: "Renamed" })
    expect(names()).toEqual(["security.setting_changed"])
    expect(events.events[0]).toMatchObject({
      entityType: "workspace_settings",
      entityId: WS,
      after: { name: "Renamed" },
    })
    expect(events.events[0]?.before).not.toMatchObject({ name: "Renamed" })
  })
})
