import { requireSystemAdmin } from "@unsealed-crm/permissions"
import {
  activateAiConnectionSchema,
  createAiConnectionSchema,
  probeAiEndpointSchema,
  updateAiConnectionSchema,
} from "./schemas"
import type {
  AiConnectionRecord,
  AiConnectionsOverview,
  AiConnectionsServiceContext,
  AiConnectionsServiceDeps,
  AiEndpoint,
  AiModelInfo,
  AiPingResult,
} from "./types"

export class AiConnectionNotFoundError extends Error {
  readonly code = "NOT_FOUND"
  constructor(id: string) {
    super(`AI connection ${id} not found`)
    this.name = "AiConnectionNotFoundError"
  }
}

/** The endpoint or model failed a probe. The message never carries the key. */
export class AiConnectionProbeError extends Error {
  readonly code = "AI_CONNECTION_FAILED"
  constructor(message: string) {
    super(message)
    this.name = "AiConnectionProbeError"
  }
}

/**
 * AI connections (spec 34 §3, BYO provider): installation-wide saved
 * OpenAI-compatible endpoints that SYSTEM ADMINS switch between — e.g. a
 * different free model each day while testing — without editing env or
 * restarting. The active one serves every workspace.
 *
 * Every method calls `requireSystemAdmin()` first (workspace owners/admins
 * are refused: this affects every workspace). Mutations write a system audit
 * row carrying the masked key hint, never the key.
 */
export function createAiConnectionsService(deps: AiConnectionsServiceDeps) {
  const now = deps.now ?? (() => new Date())

  async function load(id: string): Promise<AiConnectionRecord> {
    const found = await deps.store.findById(id)
    if (!found) throw new AiConnectionNotFoundError(id)
    return found
  }

  async function record(
    ctx: AiConnectionsServiceContext,
    action: string,
    id: string | undefined,
    before: AiConnectionRecord | null,
    after: AiConnectionRecord | null,
  ): Promise<void> {
    await deps.audit({
      actorId: ctx.actorId,
      action,
      object: "ai_connection",
      recordId: id,
      before,
      after,
      correlationId: ctx.correlationId,
    })
  }

  async function overview(ctx: AiConnectionsServiceContext): Promise<AiConnectionsOverview> {
    requireSystemAdmin(ctx)
    const connections = await deps.store.list()
    return {
      connections,
      activeId: connections.find((connection) => connection.isActive)?.id ?? null,
      environment: deps.environment,
    }
  }

  async function create(
    ctx: AiConnectionsServiceContext,
    raw: unknown,
  ): Promise<AiConnectionRecord> {
    requireSystemAdmin(ctx)
    const input = createAiConnectionSchema.parse(raw)
    const created = await deps.store.create(
      { name: input.name, baseUrl: input.baseUrl, model: input.model, apiKey: input.apiKey },
      ctx.actorId,
    )
    await record(ctx, "create", created.id, null, created)
    if (input.activate) return activate(ctx, { connectionId: created.id }).then((a) => a ?? created)
    return created
  }

  async function update(
    ctx: AiConnectionsServiceContext,
    id: string,
    raw: unknown,
  ): Promise<AiConnectionRecord> {
    requireSystemAdmin(ctx)
    const input = updateAiConnectionSchema.parse(raw)
    const before = await load(id)
    // A new endpoint, key or model invalidates the last test result.
    const retest =
      input.baseUrl !== undefined || input.apiKey !== undefined || input.model !== undefined
    const updated = await deps.store.update(
      id,
      retest ? { ...input, lastTestedAt: null, lastTestOk: null, lastTestMessage: null } : input,
      ctx.actorId,
    )
    if (!updated) throw new AiConnectionNotFoundError(id)
    await record(ctx, "update", id, before, updated)
    return updated
  }

  async function remove(ctx: AiConnectionsServiceContext, id: string): Promise<void> {
    requireSystemAdmin(ctx)
    const before = await load(id)
    await deps.store.softDelete(id, ctx.actorId)
    await record(ctx, "delete", id, before, null)
  }

  /** Switch the installation to one connection, or back to the environment with `null`. */
  async function activate(
    ctx: AiConnectionsServiceContext,
    raw: unknown,
  ): Promise<AiConnectionRecord | null> {
    requireSystemAdmin(ctx)
    const { connectionId } = activateAiConnectionSchema.parse(raw)
    if (connectionId !== null) await load(connectionId)
    const previous = (await deps.store.list()).find((c) => c.isActive) ?? null
    const active = await deps.store.setActive(connectionId, ctx.actorId)
    await record(ctx, "activate", connectionId ?? previous?.id, previous, active)
    return active
  }

  async function endpointOf(
    ctx: AiConnectionsServiceContext,
    raw: unknown,
  ): Promise<{
    endpoint: AiEndpoint
    model: string | null
    connectionId: string | null
    savedModel: string | null
  }> {
    const input = probeAiEndpointSchema.parse(raw)
    if ("connectionId" in input) {
      const saved = await deps.store.findWithKey(input.connectionId)
      if (!saved) throw new AiConnectionNotFoundError(input.connectionId)
      return {
        endpoint: { baseUrl: saved.baseUrl, apiKey: saved.apiKey },
        model: input.model ?? saved.model,
        connectionId: saved.id,
        savedModel: saved.model,
      }
    }
    return {
      endpoint: { baseUrl: input.baseUrl, apiKey: input.apiKey },
      model: input.model ?? null,
      connectionId: null,
      savedModel: null,
    }
  }

  /** The models an endpoint offers, free ones first. */
  async function listModels(
    ctx: AiConnectionsServiceContext,
    raw: unknown,
  ): Promise<AiModelInfo[]> {
    requireSystemAdmin(ctx)
    const { endpoint } = await endpointOf(ctx, raw)
    try {
      return await deps.probe.listModels(endpoint)
    } catch (err) {
      throw new AiConnectionProbeError((err as Error).message)
    }
  }

  /**
   * One tiny real request against the endpoint + model. A saved connection
   * records the outcome so the list shows which ones currently work.
   */
  async function test(ctx: AiConnectionsServiceContext, raw: unknown): Promise<AiPingResult> {
    requireSystemAdmin(ctx)
    const { endpoint, model, connectionId, savedModel } = await endpointOf(ctx, raw)
    if (model === null) throw new AiConnectionProbeError("Pick a model to test")
    // Only a test of the connection as saved updates its status; trying
    // another model on the same key (the edit dialog) must not.
    const recordOn = connectionId !== null && model === savedModel ? connectionId : null
    try {
      const result = await deps.probe.ping({ ...endpoint, model })
      if (recordOn !== null) {
        await deps.store.update(recordOn, {
          lastTestedAt: now(),
          lastTestOk: true,
          lastTestMessage: `Answered in ${(result.latencyMs / 1000).toFixed(1)}s`,
        })
      }
      return result
    } catch (err) {
      const message = (err as Error).message
      if (recordOn !== null) {
        await deps.store.update(recordOn, {
          lastTestedAt: now(),
          lastTestOk: false,
          lastTestMessage: message,
        })
      }
      throw new AiConnectionProbeError(message)
    }
  }

  return { overview, create, update, remove, activate, listModels, test }
}

export type AiConnectionsService = ReturnType<typeof createAiConnectionsService>
