import { CrmEvents, createEvent, getEventBus } from "@unsealed-crm/events"
import { canSeeRecord, requirePermission, visibleToActor } from "@unsealed-crm/permissions"
import { createCompanySchema, companyQuerySchema, updateCompanySchema } from "./schemas"
import type {
  CompaniesServiceContext,
  CompaniesServiceDeps,
  CompanyListResult,
  CompanyRecord,
  CompanyWithAddresses,
} from "./types"

export class CompanyNotFoundError extends Error {
  readonly code = "NOT_FOUND"
  constructor(id: string) {
    super(`company ${id} not found`)
    this.name = "CompanyNotFoundError"
  }
}

function permissionOf(
  ctx: CompaniesServiceContext,
  action: "read" | "create" | "update" | "delete",
) {
  return {
    workspaceId: ctx.workspaceId,
    actorId: ctx.actorId,
    role: ctx.role ?? "viewer",
    object: "company",
    action,
  }
}

/**
 * Companies domain service (mirrors the people module pattern).
 *
 * Every method:
 *  1. calls `requirePermission()` FIRST, before any read or write;
 *  2. does the work through the injected `CompaniesStore` port;
 *  3. emits the domain event via the `CrmEvents` constant (never a literal);
 *  4. writes the audit row with before/after (mutations only).
 */
export function createCompaniesService(deps: CompaniesServiceDeps) {
  const events = deps.events ?? getEventBus()

  /**
   * A record the caller may see, or null. Records outside the workspace's
   * record-visibility rule read as missing (404), so their existence never
   * leaks — and every update/delete/stage change loads through here first.
   */
  async function findVisible(ctx: CompaniesServiceContext, id: string) {
    const found = await deps.store.findById(ctx.workspaceId, id)
    return found !== null && canSeeRecord(ctx, found) ? found : null
  }

  async function list(ctx: CompaniesServiceContext, rawQuery: unknown): Promise<CompanyListResult> {
    requirePermission(permissionOf(ctx, "read"))
    const query = companyQuerySchema.parse(rawQuery)
    return deps.store.list(ctx.workspaceId, { ...query, visibleTo: visibleToActor(ctx) })
  }

  async function get(ctx: CompaniesServiceContext, id: string): Promise<CompanyWithAddresses> {
    requirePermission(permissionOf(ctx, "read"))
    const loaded = await deps.store.findWithAddresses(ctx.workspaceId, id)
    const found = loaded !== null && canSeeRecord(ctx, loaded.company) ? loaded : null
    if (!found) throw new CompanyNotFoundError(id)
    const children = (await deps.store.listChildren(ctx.workspaceId, id)).filter((child) =>
      canSeeRecord(ctx, child),
    )
    return { company: found.company, addresses: found.addresses, children }
  }

  async function create(ctx: CompaniesServiceContext, rawInput: unknown): Promise<CompanyRecord> {
    requirePermission(permissionOf(ctx, "create"))
    const input = createCompanySchema.parse(rawInput)
    const company = await deps.store.create(
      ctx.workspaceId,
      input as Record<string, unknown>,
      ctx.actorId,
    )
    await events.emit(
      createEvent({
        event: CrmEvents.CompanyCreated,
        workspaceId: ctx.workspaceId,
        actorId: ctx.actorId,
        entityType: "company",
        entityId: company.id,
        after: company,
        correlationId: ctx.correlationId,
      }),
    )
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action: "create",
      object: "company",
      recordId: company.id,
      after: company,
      correlationId: ctx.correlationId,
    })
    return company
  }

  async function update(
    ctx: CompaniesServiceContext,
    id: string,
    rawPatch: unknown,
  ): Promise<CompanyRecord> {
    requirePermission(permissionOf(ctx, "update"))
    const patch = updateCompanySchema.parse(rawPatch)
    const before = await findVisible(ctx, id)
    if (!before) throw new CompanyNotFoundError(id)
    const after = await deps.store.update(
      ctx.workspaceId,
      id,
      patch as Record<string, unknown>,
      ctx.actorId,
    )
    if (!after) throw new CompanyNotFoundError(id)
    await events.emit(
      createEvent({
        event: CrmEvents.CompanyUpdated,
        workspaceId: ctx.workspaceId,
        actorId: ctx.actorId,
        entityType: "company",
        entityId: id,
        before,
        after,
        correlationId: ctx.correlationId,
      }),
    )
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action: "update",
      object: "company",
      recordId: id,
      before,
      after,
      correlationId: ctx.correlationId,
    })
    return after
  }

  async function softDelete(ctx: CompaniesServiceContext, id: string): Promise<CompanyRecord> {
    requirePermission(permissionOf(ctx, "delete"))
    const before = await findVisible(ctx, id)
    if (!before) throw new CompanyNotFoundError(id)
    await deps.store.softDelete(ctx.workspaceId, id, ctx.actorId)
    await events.emit(
      createEvent({
        event: CrmEvents.CompanyDeleted,
        workspaceId: ctx.workspaceId,
        actorId: ctx.actorId,
        entityType: "company",
        entityId: id,
        before,
        correlationId: ctx.correlationId,
      }),
    )
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action: "delete",
      object: "company",
      recordId: id,
      before,
      correlationId: ctx.correlationId,
    })
    return before
  }

  async function restore(ctx: CompaniesServiceContext, id: string): Promise<CompanyRecord> {
    requirePermission(permissionOf(ctx, "update"))
    await deps.store.restore(ctx.workspaceId, id, visibleToActor(ctx))
    const after = await findVisible(ctx, id)
    if (!after) throw new CompanyNotFoundError(id)
    await events.emit(
      createEvent({
        event: CrmEvents.CompanyUpdated,
        workspaceId: ctx.workspaceId,
        actorId: ctx.actorId,
        entityType: "company",
        entityId: id,
        after,
        correlationId: ctx.correlationId,
      }),
    )
    await deps.audit({
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      action: "restore",
      object: "company",
      recordId: id,
      after,
      correlationId: ctx.correlationId,
    })
    return after
  }

  return { list, get, create, update, softDelete, restore }
}

export type CompaniesService = ReturnType<typeof createCompaniesService>
