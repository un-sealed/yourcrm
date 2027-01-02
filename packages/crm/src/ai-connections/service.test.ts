import { describe, expect, test } from "bun:test"
import { PermissionDeniedError } from "@unsealed-crm/permissions"
import { friendlyProbeError, isFreeModel, parseModelList } from "./probe"
import {
  AiConnectionNotFoundError,
  AiConnectionProbeError,
  createAiConnectionsService,
} from "./service"
import type { AiConnectionsStore, AiConnectionWithKey, AiEndpointProbe } from "./types"

const KEY = "test_key_0000000000000000000000000000"

function makeHarness(probe?: Partial<AiEndpointProbe>) {
  const rows = new Map<string, AiConnectionWithKey>()
  let seq = 0
  const strip = ({ apiKey: _key, ...rest }: AiConnectionWithKey) => ({ ...rest })
  const store: AiConnectionsStore = {
    list: async () => [...rows.values()].map(strip),
    findById: async (id) => {
      const row = rows.get(id)
      return row ? strip(row) : null
    },
    findWithKey: async (id) => {
      const row = rows.get(id)
      return row ? { ...row } : null
    },
    create: async (input) => {
      seq += 1
      const row: AiConnectionWithKey = {
        id: `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
        name: input.name,
        baseUrl: input.baseUrl,
        model: input.model,
        apiKey: input.apiKey,
        keyHint: `${input.apiKey.slice(0, 5)}…${input.apiKey.slice(-4)}`,
        isActive: false,
        lastTestedAt: null,
        lastTestOk: null,
        lastTestMessage: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      }
      rows.set(row.id, row)
      return strip(row)
    },
    update: async (id, patch) => {
      const row = rows.get(id)
      if (!row) return null
      Object.assign(
        row,
        Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)),
      )
      if (patch.lastTestOk === null)
        Object.assign(row, { lastTestOk: null, lastTestedAt: null, lastTestMessage: null })
      return strip(row)
    },
    setActive: async (id) => {
      for (const row of rows.values()) row.isActive = row.id === id
      const active = id === null ? undefined : rows.get(id)
      return active ? strip(active) : null
    },
    softDelete: async (id) => {
      rows.delete(id)
    },
  }
  const audits: { action: string; after?: unknown }[] = []
  const service = createAiConnectionsService({
    store,
    probe: {
      listModels: async () => [{ id: "hy4-flash-free", name: "Hy4 flash", free: true }],
      ping: async ({ model }) => ({ model, latencyMs: 1200, reply: "OK" }),
      ...probe,
    },
    environment: { configured: false, baseUrl: "https://api.openai.com/v1", model: null },
    audit: async (input) => {
      audits.push(input)
    },
  })
  const ctx = { actorId: "user-1", systemRole: "system_admin" }
  return { service, rows, audits, ctx }
}

const KIRA = {
  name: "Kira free",
  baseUrl: "https://kiraai.vn/v1/",
  apiKey: KEY,
  model: "hy4-flash-free",
}

describe("ai-connections/service", () => {
  test("create stores the connection, trims the URL and never echoes the key", async () => {
    const { service, ctx, audits } = makeHarness()
    const created = await service.create(ctx, KIRA)
    expect(created.baseUrl).toBe("https://kiraai.vn/v1")
    expect(JSON.stringify(created)).not.toContain(KEY)
    expect(JSON.stringify(audits)).not.toContain(KEY)
    expect(audits.map((a) => a.action)).toEqual(["create"])
  })

  test("activate switches the one active connection; null goes back to the environment", async () => {
    const { service, ctx, audits } = makeHarness()
    const a = await service.create(ctx, KIRA)
    const b = await service.create(ctx, { ...KIRA, name: "Other", model: "hy3" })
    await service.activate(ctx, { connectionId: a.id })
    await service.activate(ctx, { connectionId: b.id })
    let overview = await service.overview(ctx)
    expect(overview.activeId).toBe(b.id)
    expect(overview.connections.filter((c) => c.isActive)).toHaveLength(1)
    await service.activate(ctx, { connectionId: null })
    overview = await service.overview(ctx)
    expect(overview.activeId).toBeNull()
    expect(audits.filter((entry) => entry.action === "activate")).toHaveLength(3)
  })

  test("create with activate makes it live straight away", async () => {
    const { service, ctx } = makeHarness()
    const created = await service.create(ctx, { ...KIRA, activate: true })
    expect(created.isActive).toBe(true)
  })

  test("changing the model clears the last test result", async () => {
    const { service, ctx } = makeHarness()
    const created = await service.create(ctx, KIRA)
    await service.test(ctx, { connectionId: created.id })
    expect((await service.overview(ctx)).connections[0]?.lastTestOk).toBe(true)
    const updated = await service.update(ctx, created.id, { model: "hy3" })
    expect(updated.lastTestOk).toBeNull()
  })

  test("a failed test is recorded and reported without the key", async () => {
    const { service, ctx } = makeHarness({
      ping: async () => {
        throw new Error("402 quota exhausted")
      },
    })
    const created = await service.create(ctx, KIRA)
    await expect(service.test(ctx, { connectionId: created.id })).rejects.toThrow(
      AiConnectionProbeError,
    )
    const row = (await service.overview(ctx)).connections[0]
    expect(row?.lastTestOk).toBe(false)
    expect(row?.lastTestMessage).toContain("402")
  })

  test("trying another model on a saved key does not change its status", async () => {
    const { service, ctx } = makeHarness({
      ping: async ({ model }) => {
        if (model === "nope") throw new Error("model_not_found")
        return { model, latencyMs: 900, reply: "OK" }
      },
    })
    const created = await service.create(ctx, KIRA)
    await service.test(ctx, { connectionId: created.id })
    await expect(service.test(ctx, { connectionId: created.id, model: "nope" })).rejects.toThrow()
    expect((await service.overview(ctx)).connections[0]?.lastTestOk).toBe(true)
  })

  test("drafts can be probed before saving", async () => {
    const { service, ctx } = makeHarness()
    const models = await service.listModels(ctx, { baseUrl: "https://kiraai.vn/v1", apiKey: KEY })
    expect(models[0]?.free).toBe(true)
    const ping = await service.test(ctx, {
      baseUrl: "https://kiraai.vn/v1",
      apiKey: KEY,
      model: "hy3",
    })
    expect(ping.model).toBe("hy3")
  })

  test("only system admins — a workspace owner or anyone else is refused", async () => {
    const { service } = makeHarness()
    for (const ctx of [
      { actorId: "owner-1" },
      { actorId: "x", systemRole: null },
      { actorId: "y", systemRole: "admin" },
    ]) {
      await expect(service.overview(ctx)).rejects.toThrow(PermissionDeniedError)
      await expect(service.create(ctx, KIRA)).rejects.toThrow(PermissionDeniedError)
    }
  })

  test("unknown ids are not found", async () => {
    const { service, ctx } = makeHarness()
    await expect(
      service.activate(ctx, { connectionId: "00000000-0000-4000-8000-00000000ffff" }),
    ).rejects.toThrow(AiConnectionNotFoundError)
  })

  test("bad input is rejected", async () => {
    const { service, ctx } = makeHarness()
    await expect(service.create(ctx, { ...KIRA, baseUrl: "kiraai.vn" })).rejects.toThrow()
    await expect(service.create(ctx, { ...KIRA, apiKey: "x" })).rejects.toThrow()
  })
})

describe("ai-connections/probe", () => {
  test("friendlyProbeError keeps the gateway's message, not its JSON, and never the key", () => {
    const raw = `ai provider request failed (404): {"error":{"message":"Model 'x' is not supported","code":"model_not_found"}}`
    expect(friendlyProbeError(raw, KEY)).toBe("Model 'x' is not supported (HTTP 404)")
    expect(friendlyProbeError(`bad key ${KEY}`, KEY)).toBe("bad key [redacted]")
    expect(friendlyProbeError("plain failure", KEY)).toBe("plain failure")
  })

  test("free detection covers is_free, :free ids and zero pricing", () => {
    expect(isFreeModel({ id: "hy4-flash-free", is_free: true })).toBe(true)
    expect(isFreeModel({ id: "deepseek/deepseek-chat:free" })).toBe(true)
    expect(isFreeModel({ id: "x", pricing: { prompt: "0", completion: "0" } })).toBe(true)
    expect(isFreeModel({ id: "x", pricing: { prompt: "0.000001", completion: "0" } })).toBe(false)
    expect(isFreeModel({ id: "gpt" })).toBe(false)
    expect(
      isFreeModel({
        id: "x",
        input_cost_per_million_tokens_usd: 0,
        output_cost_per_million_tokens_usd: 0,
      }),
    ).toBe(true)
    expect(
      isFreeModel({
        id: "x",
        input_cost_per_million_tokens_usd: 4,
        output_cost_per_million_tokens_usd: 0,
      }),
    ).toBe(false)
  })

  test("parseModelList keeps active chat models, free first", () => {
    const models = parseModelList({
      data: [
        { id: "b-paid", type: "chat", status: "active" },
        { id: "a-free", is_free: true, name: "A" },
        { id: "embed", type: "embedding" },
        { id: "tts-1", supports_completions: false },
        { id: "down", status: "disabled" },
        { nope: true },
      ],
    })
    expect(models.map((m) => m.id)).toEqual(["a-free", "b-paid"])
    expect(parseModelList("garbage")).toEqual([])
  })
})
