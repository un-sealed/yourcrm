import { SecurityEvents } from "@unsealed-crm/events"
import { PermissionDeniedError, requirePermission } from "@unsealed-crm/permissions"
import { RefusedError } from "@unsealed-crm/validation"
import { createDomainEventEmitter } from "../domain-events"
import {
  checkWorkspaceInviteRole,
  checkWorkspaceLeave,
  checkWorkspaceMemberActivation,
  checkWorkspaceRoleChange,
  LAST_OWNER_REASON,
  type RoleGuardVerdict,
} from "./roles"
import {
  workspaceInviteCreateSchema,
  workspaceInviteQuerySchema,
  workspaceMemberQuerySchema,
  workspaceMemberRolePatchSchema,
  workspaceSettingsPatchSchema,
} from "./schemas"
import type {
  SettingsPage,
  SettingsServiceContext,
  WorkspaceInviteIssued,
  WorkspaceInviteRecord,
  WorkspaceMemberDeactivation,
  WorkspaceMemberRecord,
  WorkspaceSettingsRecord,
  WorkspaceSettingsServiceDeps,
} from "./types"

/**
 * Workspace settings + member management service (specs 40 + 41, P0).
 *
 * THE RISK IN THIS MODULE IS PRIVILEGE ESCALATION, so every mutation runs
 * two gates, in this order:
 *
 *   1. `requirePermission({ action: "admin" })` — the shared role-rank
 *      policy. Members and viewers never get past this line.
 *   2. A relational guard from `./roles.ts` — self-promotion, owner
 *      protection, granting above your own rank, and removing the last
 *      owner. `@unsealed-crm/permissions` cannot express these because they
 *      depend on the target row and on the rest of the workspace.
 *
 * Both denials surface as the same `PermissionDeniedError` (HTTP 403), so a
 * blocked escalation is indistinguishable from a blocked role — an attacker
 * learns nothing from the status code.
 *
 * Every mutation writes an audit row through the injected `AuditWriter`.
 * This is the module that proves the audit trail works, so the rule here is
 * absolute: no settings write returns without an audit row.
 *
 * INVITES ARE TOKENS, NOT PASSWORDS. `invite()` generates a 32-byte CSPRNG
 * token, mails it, and persists only `hash(token)` with an expiry. Only when
 * it cannot be mailed does the admin get it, once, to pass on. Nothing in
 * this service, the repository or the API can read a raw token back;
 * "resend" mints a new one and kills the old link by overwriting the hash.
 * Accepting an invitation creates accounts and sessions, so it lives in
 * `@unsealed-crm/auth` (`account-service.ts`).
 *
 * WHEN SOMEBODY LEAVES OR IS DEACTIVATED, everything that could still act for
 * them ends with the membership: the API keys they made are revoked for good,
 * open invitations they sent are withdrawn, and live connections are closed.
 * Reactivating gives back the membership and nothing else.
 *
 * EXTENSION POINTS (explicitly out of P0 scope, spec 40 §3): SAML/OIDC SSO,
 * SCIM provisioning, passkeys, IP allowlists and encryption-key rotation.
 * None is stubbed here — a stub would look like a security control that is
 * not one.
 *
 * EVENTS: the `SecurityEvents` group. An invite event never carries the
 * token or its hash, so nobody can join a workspace with what a webhook
 * receiver got. Sending an invite again is audited and not announced: the
 * same person is still invited to the same role.
 */

const DEFAULT_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000

export class WorkspaceSettingsNotFoundError extends Error {
  readonly code = "NOT_FOUND"
  constructor(workspaceId: string) {
    super(`workspace ${workspaceId} not found`)
    this.name = "WorkspaceSettingsNotFoundError"
  }
}

export class WorkspaceMemberNotFoundError extends Error {
  readonly code = "NOT_FOUND"
  constructor(membershipId: string) {
    super(`membership ${membershipId} not found`)
    this.name = "WorkspaceMemberNotFoundError"
  }
}

export class WorkspaceInviteNotFoundError extends Error {
  readonly code = "NOT_FOUND"
  constructor(id: string) {
    super(`invitation ${id} not found`)
    this.name = "WorkspaceInviteNotFoundError"
  }
}

export class WorkspaceInviteConflictError extends RefusedError {
  constructor() {
    super("This person has already been invited. Resend or revoke that invitation.", "email")
    this.name = "WorkspaceInviteConflictError"
  }
}

export class WorkspaceMemberConflictError extends Error {
  readonly code = "CONFLICT"
  constructor(email: string) {
    super(`${email} is a member of this workspace already`)
    this.name = "WorkspaceMemberConflictError"
  }
}

function permissionOf(
  ctx: SettingsServiceContext,
  object: string,
  action: "read" | "admin" = "admin",
) {
  return {
    workspaceId: ctx.workspaceId,
    actorId: ctx.actorId,
    role: ctx.role ?? "viewer",
    object,
    action,
  }
}

/** Turn a role-guard denial into the shared 403 error. */
function enforce(
  ctx: SettingsServiceContext,
  object: string,
  verdict: RoleGuardVerdict,
  recordId?: string,
): void {
  if (verdict.allowed) return
  throw new PermissionDeniedError(
    { ...permissionOf(ctx, object), ...(recordId === undefined ? {} : { recordId }) },
    verdict.reason,
  )
}

/** The store refused in the last moment what the check before it still allowed. */
async function withLastOwnerGuard<T>(
  ctx: SettingsServiceContext,
  membershipId: string,
  change: () => Promise<T>,
): Promise<T> {
  try {
    return await change()
  } catch (err) {
    if ((err as { code?: unknown } | null)?.code !== "LAST_OWNER") throw err
    throw new PermissionDeniedError(
      { ...permissionOf(ctx, "membership"), recordId: membershipId },
      LAST_OWNER_REASON,
    )
  }
}

/** An invite as events show it: who, as what, until when. Nothing that lets anybody in. */
function inviteState(invite: WorkspaceInviteRecord): Record<string, unknown> {
  return {
    id: invite.id,
    email: invite.email,
    role: invite.role,
    invitedBy: invite.invitedBy,
    expiresAt: invite.expiresAt,
    acceptedAt: invite.acceptedAt,
    revokedAt: invite.revokedAt,
  }
}

export function createWorkspaceSettingsService(deps: WorkspaceSettingsServiceDeps) {
  const emit = createDomainEventEmitter(deps.events)
  const now = deps.now ?? (() => new Date())
  const ttl = deps.inviteTtlMs ?? DEFAULT_INVITE_TTL_MS

  // --- workspace profile ---------------------------------------------------

  async function getWorkspace(ctx: SettingsServiceContext): Promise<WorkspaceSettingsRecord> {
    // READING the profile is open to every member: the name, timezone,
    // currency and date format drive how the whole app renders for them
    // (the sidebar's workspace switcher reads it for everyone). Changing
    // it — `updateWorkspace` — stays owner/admin.
    requirePermission(permissionOf(ctx, "workspace_settings", "read"))
    const found = await deps.store.getWorkspace(ctx.workspaceId)
    if (!found) throw new WorkspaceSettingsNotFoundError(ctx.workspaceId)
    return found
  }

  async function updateWorkspace(
    ctx: SettingsServiceContext,
    rawPatch: unknown,
  ): Promise<WorkspaceSettingsRecord> {
    requirePermission(permissionOf(ctx, "workspace_settings"))
    const patch = workspaceSettingsPatchSchema.parse(rawPatch)
    const before = await deps.store.getWorkspace(ctx.workspaceId)
    if (!before) throw new WorkspaceSettingsNotFoundError(ctx.workspaceId)
    const after = await deps.store.updateWorkspace(ctx.workspaceId, patch, ctx.actorId)
    if (!after) throw new WorkspaceSettingsNotFoundError(ctx.workspaceId)
    await emit(ctx, {
      event: SecurityEvents.SettingChanged,
      entityType: "workspace_settings",
      entityId: ctx.workspaceId,
      before,
      after,
    })
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action: "settings.update",
      object: "workspace_settings",
      recordId: ctx.workspaceId,
      before,
      after,
      correlationId: ctx.correlationId,
    })
    return after
  }

  // --- members -------------------------------------------------------------

  async function listMembers(
    ctx: SettingsServiceContext,
    rawQuery: unknown,
  ): Promise<SettingsPage<WorkspaceMemberRecord>> {
    requirePermission(permissionOf(ctx, "membership"))
    const query = workspaceMemberQuerySchema.parse(rawQuery)
    return deps.store.listMembers(ctx.workspaceId, query)
  }

  async function getMember(
    ctx: SettingsServiceContext,
    membershipId: string,
  ): Promise<WorkspaceMemberRecord> {
    requirePermission(permissionOf(ctx, "membership"))
    const found = await deps.store.findMember(ctx.workspaceId, membershipId)
    if (!found) throw new WorkspaceMemberNotFoundError(membershipId)
    return found
  }

  /**
   * Change a member's workspace role.
   *
   * Denied for: changing your own role (self-escalation), touching an owner
   * while not an owner, granting a role above your own, and demoting the
   * last owner. See `./roles.ts` for why each one matters.
   */
  async function changeMemberRole(
    ctx: SettingsServiceContext,
    membershipId: string,
    rawPatch: unknown,
  ): Promise<WorkspaceMemberRecord> {
    requirePermission(permissionOf(ctx, "membership"))
    const { role } = workspaceMemberRolePatchSchema.parse(rawPatch)
    const before = await deps.store.findMember(ctx.workspaceId, membershipId)
    if (!before) throw new WorkspaceMemberNotFoundError(membershipId)
    const activeOwnerCount = await deps.store.countActiveOwners(ctx.workspaceId)
    enforce(
      ctx,
      "membership",
      checkWorkspaceRoleChange({
        actorId: ctx.actorId,
        actorRole: ctx.role ?? "viewer",
        target: {
          membershipId: before.membershipId,
          userId: before.userId,
          role: before.role,
          active: before.active,
        },
        nextRole: role,
        activeOwnerCount,
      }),
      membershipId,
    )
    const changed = await withLastOwnerGuard(ctx, membershipId, () =>
      deps.store.updateMemberRole(ctx.workspaceId, membershipId, role, ctx.actorId),
    )
    if (!changed) throw new WorkspaceMemberNotFoundError(membershipId)
    const { member: after, revokedInvites } = changed
    await emit(ctx, {
      event: SecurityEvents.RoleUpdated,
      entityType: "membership",
      entityId: membershipId,
      before,
      after,
    })
    await announceWithdrawn(ctx, revokedInvites)
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action: "membership.role_changed",
      object: "membership",
      recordId: membershipId,
      before: { role: before.role },
      after: {
        role: after.role,
        ...(revokedInvites.length > 0 ? { revokedInvites: revokedInvites.length } : {}),
      },
      correlationId: ctx.correlationId,
    })
    return after
  }

  /** Deactivate (soft-delete) or reactivate a membership. */
  async function setMemberActive(
    ctx: SettingsServiceContext,
    membershipId: string,
    active: boolean,
  ): Promise<WorkspaceMemberRecord> {
    requirePermission(permissionOf(ctx, "membership"))
    const before = await deps.store.findMember(ctx.workspaceId, membershipId)
    if (!before) throw new WorkspaceMemberNotFoundError(membershipId)
    const activeOwnerCount = await deps.store.countActiveOwners(ctx.workspaceId)
    enforce(
      ctx,
      "membership",
      checkWorkspaceMemberActivation({
        actorId: ctx.actorId,
        actorRole: ctx.role ?? "viewer",
        target: {
          membershipId: before.membershipId,
          userId: before.userId,
          role: before.role,
          active: before.active,
        },
        active,
        activeOwnerCount,
      }),
      membershipId,
    )
    if (!active) {
      const ended = await endMembership(ctx, before)
      await deps.audit({
        workspaceId: ctx.workspaceId,
        actorId: ctx.actorId,
        action: "membership.deactivated",
        object: "membership",
        recordId: membershipId,
        before: { active: true },
        after: {
          active: false,
          revokedApiKeys: ended.revokedApiKeys,
          revokedInvites: ended.revokedInvites.length,
        },
        correlationId: ctx.correlationId,
      })
      return ended.member
    }
    const after = await deps.store.reactivateMember(ctx.workspaceId, membershipId, ctx.actorId)
    if (!after) throw new WorkspaceMemberNotFoundError(membershipId)
    if (before.active !== after.active) {
      await emit(ctx, {
        event: SecurityEvents.MemberActivated,
        entityType: "membership",
        entityId: membershipId,
        before,
        after,
      })
    }
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action: "membership.reactivated",
      object: "membership",
      recordId: membershipId,
      before: { active: before.active },
      after: { active: after.active },
      correlationId: ctx.correlationId,
    })
    return after
  }

  async function endMembership(
    ctx: SettingsServiceContext,
    before: WorkspaceMemberRecord,
  ): Promise<WorkspaceMemberDeactivation> {
    const { membershipId } = before
    const ended = await withLastOwnerGuard(ctx, membershipId, () =>
      deps.store.deactivateMember(ctx.workspaceId, membershipId, ctx.actorId),
    )
    if (!ended) throw new WorkspaceMemberNotFoundError(membershipId)
    await deps.onAccessEnded?.(ctx.workspaceId, ended.member.userId)
    await emit(ctx, {
      event: SecurityEvents.MemberDeactivated,
      entityType: "membership",
      entityId: membershipId,
      before,
      after: ended.member,
    })
    await announceWithdrawn(ctx, ended.revokedInvites)
    return ended
  }

  /** Invitations that ended together with the rights of whoever sent them. */
  async function announceWithdrawn(
    ctx: SettingsServiceContext,
    invites: WorkspaceInviteRecord[],
  ): Promise<void> {
    for (const invite of invites) {
      await emit(ctx, {
        event: SecurityEvents.InviteRevoked,
        entityType: "workspace_invite",
        entityId: invite.id,
        before: inviteState({ ...invite, revokedAt: null }),
        after: inviteState(invite),
      })
    }
  }

  /**
   * Leave the workspace. Everybody may, whatever their role, except the last
   * owner: nobody could run the workspace afterwards.
   */
  async function leave(ctx: SettingsServiceContext): Promise<void> {
    requirePermission(permissionOf(ctx, "membership", "read"))
    const own = await deps.store.findActiveMemberByUser(ctx.workspaceId, ctx.actorId)
    if (!own) throw new WorkspaceMemberNotFoundError(ctx.actorId)
    const activeOwnerCount = await deps.store.countActiveOwners(ctx.workspaceId)
    enforce(ctx, "membership", checkWorkspaceLeave(own.role, activeOwnerCount), own.membershipId)
    const ended = await endMembership(ctx, own)
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action: "membership.left",
      object: "membership",
      recordId: own.membershipId,
      before: { role: own.role },
      after: {
        active: false,
        revokedApiKeys: ended.revokedApiKeys,
        revokedInvites: ended.revokedInvites.length,
      },
      correlationId: ctx.correlationId,
    })
  }

  // --- invitations ---------------------------------------------------------

  async function listInvites(
    ctx: SettingsServiceContext,
    rawQuery: unknown,
  ): Promise<SettingsPage<WorkspaceInviteRecord>> {
    requirePermission(permissionOf(ctx, "workspace_invite"))
    const query = workspaceInviteQuerySchema.parse(rawQuery)
    return deps.store.listInvites(ctx.workspaceId, query)
  }

  /**
   * Hand a new link over: by email, or to the admin when that is not possible.
   * The token never goes to both. If the email fails, the invitation is first
   * marked as not mailed and only then shown, so that the admin cannot use it
   * to confirm an address that is not theirs.
   */
  async function deliver(
    ctx: SettingsServiceContext,
    invite: WorkspaceInviteRecord,
    token: string,
  ): Promise<WorkspaceInviteIssued> {
    if (invite.emailedAt === null) {
      return { invite, token, delivery: "link", emailFailed: false }
    }
    const [workspace, inviter] = await Promise.all([
      deps.store.getWorkspace(ctx.workspaceId),
      deps.store.findActiveMemberByUser(ctx.workspaceId, ctx.actorId),
    ])
    try {
      await deps.inviteMail.send({
        to: invite.email,
        token,
        workspaceName: workspace?.name ?? "",
        inviterName: inviter?.name ?? null,
        role: invite.role,
        expiresInMinutes: Math.round(ttl / 60_000),
      })
      return { invite, token: null, delivery: "email", emailFailed: false }
    } catch {
      await deps.store.markInviteNotEmailed(ctx.workspaceId, invite.id, deps.tokens.hash(token))
      return {
        invite: { ...invite, emailedAt: null },
        token,
        delivery: "link",
        emailFailed: true,
      }
    }
  }

  /** Invite somebody by email. */
  async function invite(
    ctx: SettingsServiceContext,
    rawInput: unknown,
  ): Promise<WorkspaceInviteIssued> {
    requirePermission(permissionOf(ctx, "workspace_invite"))
    const input = workspaceInviteCreateSchema.parse(rawInput)
    enforce(
      ctx,
      "workspace_invite",
      checkWorkspaceInviteRole({
        actorId: ctx.actorId,
        actorRole: ctx.role ?? "viewer",
        role: input.role,
      }),
    )
    if (await deps.store.isActiveMemberEmail(ctx.workspaceId, input.email)) {
      throw new WorkspaceMemberConflictError(input.email)
    }
    const pending = await deps.store.findPendingInviteByEmail(ctx.workspaceId, input.email)
    if (pending) throw new WorkspaceInviteConflictError()
    const token = deps.tokens.generate()
    const created = await deps.store.createInvite(
      ctx.workspaceId,
      {
        email: input.email,
        role: input.role,
        tokenHash: deps.tokens.hash(token),
        expiresAt: new Date(now().getTime() + ttl),
        invitedBy: ctx.actorId,
        emailedAt: deps.inviteMail.delivers ? now() : null,
      },
      ctx.actorId,
    )
    await emit(ctx, {
      event: SecurityEvents.UserInvited,
      entityType: "workspace_invite",
      entityId: created.id,
      after: inviteState(created),
    })
    const issued = await deliver(ctx, created, token)
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action: "invite.created",
      object: "workspace_invite",
      recordId: created.id,
      // An audit row must never carry the credential.
      after: {
        email: created.email,
        role: created.role,
        expiresAt: created.expiresAt,
        delivery: issued.delivery,
      },
      correlationId: ctx.correlationId,
    })
    return issued
  }

  /** Resend: mint a new token and expiry, invalidating the previous link. */
  async function resendInvite(
    ctx: SettingsServiceContext,
    id: string,
  ): Promise<WorkspaceInviteIssued> {
    requirePermission(permissionOf(ctx, "workspace_invite"))
    const before = await deps.store.findInvite(ctx.workspaceId, id)
    if (!before) throw new WorkspaceInviteNotFoundError(id)
    enforce(
      ctx,
      "workspace_invite",
      checkWorkspaceInviteRole({
        actorId: ctx.actorId,
        actorRole: ctx.role ?? "viewer",
        role: before.role,
      }),
      id,
    )
    const token = deps.tokens.generate()
    const rotated = await deps.store.rotateInviteToken(
      ctx.workspaceId,
      id,
      deps.tokens.hash(token),
      new Date(now().getTime() + ttl),
      ctx.actorId,
      deps.inviteMail.delivers ? now() : null,
    )
    if (!rotated) throw new WorkspaceInviteNotFoundError(id)
    const issued = await deliver(ctx, rotated, token)
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action: "invite.resent",
      object: "workspace_invite",
      recordId: id,
      before: { expiresAt: before.expiresAt },
      after: {
        email: rotated.email,
        role: rotated.role,
        expiresAt: rotated.expiresAt,
        delivery: issued.delivery,
      },
      correlationId: ctx.correlationId,
    })
    return issued
  }

  async function revokeInvite(
    ctx: SettingsServiceContext,
    id: string,
  ): Promise<WorkspaceInviteRecord> {
    requirePermission(permissionOf(ctx, "workspace_invite"))
    const before = await deps.store.findInvite(ctx.workspaceId, id)
    if (!before) throw new WorkspaceInviteNotFoundError(id)
    const revoked = await deps.store.revokeInvite(ctx.workspaceId, id, ctx.actorId)
    if (!revoked) throw new WorkspaceInviteNotFoundError(id)
    await emit(ctx, {
      event: SecurityEvents.InviteRevoked,
      entityType: "workspace_invite",
      entityId: id,
      before: inviteState(before),
      after: inviteState(revoked),
    })
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action: "invite.revoked",
      object: "workspace_invite",
      recordId: id,
      before: { email: before.email, role: before.role },
      after: { revokedAt: revoked.revokedAt },
      correlationId: ctx.correlationId,
    })
    return revoked
  }

  return {
    getWorkspace,
    updateWorkspace,
    listMembers,
    getMember,
    changeMemberRole,
    setMemberActive,
    leave,
    listInvites,
    invite,
    resendInvite,
    revokeInvite,
  }
}

export type WorkspaceSettingsService = ReturnType<typeof createWorkspaceSettingsService>
