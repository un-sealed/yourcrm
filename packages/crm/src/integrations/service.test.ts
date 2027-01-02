import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { EventBus } from "@unsealed-crm/events"
import { IntegrationProviderError } from "@unsealed-crm/integrations"
import {
  captureEvents,
  createStore,
  expectDenied,
  makeBaseRecord,
  makeServiceContext,
  makeSession,
  type CapturedEvents,
} from "@unsealed-crm/testing"
import type { BaseRecord } from "@unsealed-crm/validation"
import { z } from "zod"
import { IntegrationEvents } from "./event-names"
import { createGenericWebhookIntegrationProvider } from "./generic-webhook-provider"
import {
  createIntegrationsService,
  IntegrationConnectFailedError,
  IntegrationConnectionNotFoundError,
  IntegrationOAuthNotSupportedError,
  IntegrationProviderNotRegisteredError,
  IntegrationSecretRequiredError,
  IntegrationWebhookBusyError,
  IntegrationWebhookHandlerError,
  redactIntegrationSecrets,
  type IntegrationsService,
} from "./service"
import {
  createIntegrationProviderCatalog,
  type IntegrationAuditInput,
  type IntegrationConnectionRecord,
  type IntegrationCredentialKindValue,
  type IntegrationCredentialMetadataRecord,
  type IntegrationProviderPort,
  type IntegrationWebhookEventRecord,
} from "./types"
import {
  IntegrationSignatureError,
  signIntegrationSvixWebhook,
  signIntegrationWebhookBody,
} from "./webhook-signature"

const API_KEY = "sk-live-0123456789abcdef4f2a"
const WEBHOOK_SECRET = "whsec_0123456789abcdef0123456789"

type StoredConnection = BaseRecord & Record<string, unknown>

/** Webhook lookup is workspace-blind by design; the fake mirrors that. */
const allConnections = new Map<string, StoredConnection>()

type Harness = {
  service: IntegrationsService
  events: CapturedEvents
  audits: IntegrationAuditInput[]
  secrets: Map<string, string>
  credentialRows: Map<string, IntegrationCredentialMetadataRecord>
  webhookRows: (IntegrationWebhookEventRecord & { payload: unknown })[]
  handled: unknown[]
  connections: ReturnType<typeof createStore<StoredConnection>>
}

function maskFake(secret: string): string {
  return secret.length < 12 ? "••••" : `${secret.slice(0, 3)}…${secret.slice(-4)}`
}

type HarnessOptions = {
  providers?: IntegrationProviderPort[]
  handlerThrows?: boolean
}

/** Real domain service over hermetic in-memory stores. */
function makeHarness(options: HarnessOptions = {}): Harness {
  const connections = createStore<StoredConnection>()
  const secrets = new Map<string, string>()
  const credentialRows = new Map<string, IntegrationCredentialMetadataRecord>()
  const webhookRows: (IntegrationWebhookEventRecord & { payload: unknown })[] = []
  const audits: IntegrationAuditInput[] = []
  const handled: unknown[] = []
  const bus = new EventBus()
  const events = captureEvents(bus)
  const slot = (connectionId: string, kind: string) => `${connectionId}:${kind}`

  const providers = options.providers ?? [
    createGenericWebhookIntegrationProvider({
      onDelivery: async (payload) => {
        if (options.handlerThrows) throw new Error(`boom while handling ${API_KEY}`)
        handled.push(payload)
      },
    }),
  ]

  const service = createIntegrationsService({
    providers: createIntegrationProviderCatalog(providers),
    store: {
      list: async (workspaceId, query) => {
        const rows = connections.list(workspaceId).filter((row) => {
          if (query.providerId && row.providerId !== query.providerId) return false
          if (query.status && row.status !== query.status) return false
          return true
        })
        const limit = query.limit ?? 25
        return {
          data: rows.slice(0, limit) as unknown as IntegrationConnectionRecord[],
          pagination: { nextCursor: null, limit },
        }
      },
      findById: async (workspaceId, id) =>
        connections.get(id, workspaceId) as IntegrationConnectionRecord | null,
      findForWebhook: async (id) =>
        (allConnections.get(id) as IntegrationConnectionRecord | undefined) ?? null,
      create: async (workspaceId, input, actorId) => {
        const row = connections.insert({
          ...makeBaseRecord({ workspaceId, createdBy: actorId, updatedBy: actorId }),
          ...input,
        })
        allConnections.set(row.id, row)
        return row as unknown as IntegrationConnectionRecord
      },
      update: async (workspaceId, id, patch) => {
        // As in Postgres: an account can be connected once per workspace.
        const providerId = connections.get(id, workspaceId)?.providerId
        const taken = connections
          .list(workspaceId)
          .some(
            (row) =>
              row.id !== id &&
              row.providerId === providerId &&
              typeof patch.externalAccountId === "string" &&
              row.externalAccountId === patch.externalAccountId,
          )
        if (taken) throw Object.assign(new Error("duplicate key"), { code: "23505" })
        const row = connections.update(id, workspaceId, patch)
        if (row) allConnections.set(row.id, row)
        return (row as IntegrationConnectionRecord | null) ?? null
      },
      softDelete: async (workspaceId, id) => {
        connections.remove(id, workspaceId)
        allConnections.delete(id)
      },
    },
    credentials: {
      put: async (workspaceId, input) => {
        secrets.set(slot(input.connectionId, input.kind), input.secret)
        const row: IntegrationCredentialMetadataRecord = {
          id: `cred_${input.connectionId}_${input.kind}`,
          connectionId: input.connectionId,
          kind: input.kind,
          hint: input.hint ?? maskFake(input.secret),
          scopes: [...(input.scopes ?? [])],
        }
        credentialRows.set(slot(input.connectionId, input.kind), row)
        return row
      },
      listMetadata: async (_workspaceId, connectionId) =>
        [...credentialRows.values()].filter((row) => row.connectionId === connectionId),
      readSecret: async (
        _workspaceId: string,
        connectionId: string,
        kind: IntegrationCredentialKindValue,
      ) => secrets.get(slot(connectionId, kind)) ?? null,
      delete: async (_workspaceId, connectionId, kind) => {
        secrets.delete(slot(connectionId, kind))
        credentialRows.delete(slot(connectionId, kind))
      },
      deleteAll: async (_workspaceId, connectionId) => {
        for (const key of [...secrets.keys()]) {
          if (key.startsWith(`${connectionId}:`)) secrets.delete(key)
        }
        for (const key of [...credentialRows.keys()]) {
          if (key.startsWith(`${connectionId}:`)) credentialRows.delete(key)
        }
      },
    },
    webhooks: {
      find: async (_workspaceId, connectionId, providerEventId) =>
        webhookRows.find(
          (row) => row.connectionId === connectionId && row.providerEventId === providerEventId,
        ) ?? null,
      record: async (workspaceId, input) => {
        const row = {
          id: `whe_${webhookRows.length + 1}`,
          workspaceId,
          connectionId: input.connectionId,
          providerId: input.providerId,
          providerEventId: input.providerEventId,
          eventType: input.eventType ?? null,
          status: "received",
          payload: input.payload,
        }
        webhookRows.push(row)
        return row
      },
      mark: async (_workspaceId, id, status, patch) => {
        const row = webhookRows.find((candidate) => candidate.id === id)
        if (row) {
          row.status = status
          if (patch?.eventType !== undefined) row.eventType = patch.eventType
          if (patch?.error !== undefined) row.error = patch.error
        }
      },
      list: async (_workspaceId, connectionId) =>
        webhookRows.filter((row) => row.connectionId === connectionId),
    },
    audit: async (input) => {
      audits.push(input)
    },
    events: bus,
    now: () => new Date("2026-09-19T12:00:00.000Z"),
  })

  return { service, events, audits, secrets, credentialRows, webhookRows, handled, connections }
}

function oauthProvider(): IntegrationProviderPort {
  return {
    id: "oauth-only",
    displayName: "OAuth Only",
    category: "email",
    capabilities: ["email.send"],
    authKind: "oauth2",
    configSchema: z.object({}),
    connect: async () => ({}),
    disconnect: async () => undefined,
    healthCheck: async () => ({ status: "connected" }),
  }
}

function failingProvider(): IntegrationProviderPort {
  return {
    ...createGenericWebhookIntegrationProvider(),
    id: "flaky",
    displayName: "Flaky",
    connect: async ({ secret }) => {
      throw new Error(`upstream rejected key ${String(secret)}`)
    },
    healthCheck: async () => {
      throw new Error(`health probe failed for ${API_KEY}`)
    },
  }
}

function connectInput(overrides: Record<string, unknown> = {}) {
  return {
    providerId: "generic-webhook",
    displayName: "Ops automation",
    config: { allowedEventTypes: [] },
    apiKey: API_KEY,
    webhookSecret: WEBHOOK_SECRET,
    ...overrides,
  }
}

function signedDelivery(body: string) {
  return {
    "x-unsealed-crm-signature": signIntegrationWebhookBody({
      secret: WEBHOOK_SECRET,
      rawBody: body,
      algorithm: "sha256",
      prefix: "sha256=",
    }),
  }
}

describe("integrations/service", () => {
  let harness: Harness
  let ctx: ReturnType<typeof makeServiceContext>

  beforeEach(() => {
    allConnections.clear()
    harness = makeHarness()
    ctx = makeServiceContext({ session: makeSession({ role: "admin" }) })
  })

  afterEach(() => {
    harness.events.release()
  })

  test("connect installs a provider, seals the secret and emits integration.connected", async () => {
    const detail = await harness.service.connect(ctx, connectInput())
    expect(detail.connection.status).toBe("connected")
    expect(detail.connection.providerId).toBe("generic-webhook")
    expect(detail.webhookPath).toBe(`/api/v1/integrations/${detail.connection.id}/webhook`)
    harness.events.expectEmitted(IntegrationEvents.Connected, {
      workspaceId: ctx.workspaceId,
      entityId: detail.connection.id,
    })
    expect(harness.audits.map((a) => a.action)).toContain("connect")
    expect(harness.secrets.get(`${detail.connection.id}:api_key`)).toBe(API_KEY)
    expect(harness.secrets.get(`${detail.connection.id}:webhook_secret`)).toBe(WEBHOOK_SECRET)
  })

  test("no response carries a credential — only a masked hint", async () => {
    const detail = await harness.service.connect(ctx, connectInput())
    const serialised = JSON.stringify(detail)
    expect(serialised).not.toContain(API_KEY)
    expect(serialised).not.toContain(WEBHOOK_SECRET)
    expect(detail.credentials.map((c) => c.hint)).toContain("sk-…4f2a")

    const fetched = await harness.service.getConnection(ctx, detail.connection.id)
    expect(JSON.stringify(fetched)).not.toContain(API_KEY)

    const listed = await harness.service.listConnections(ctx, {})
    expect(JSON.stringify(listed)).not.toContain(API_KEY)
  })

  test("nothing of a password is stored readable, when it is set and when it changes", async () => {
    const mail = makeHarness({
      providers: [
        { ...createGenericWebhookIntegrationProvider(), id: "mail", secretIsPassword: true },
      ],
    })
    const readable = () => [...mail.credentialRows.values()].map(({ kind, hint }) => [kind, hint])
    const { connection } = await mail.service.connect(ctx, connectInput({ providerId: "mail" }))
    // The webhook secret is a random key like any other.
    const webhook = ["webhook_secret", maskFake(WEBHOOK_SECRET)]
    expect(readable()).toEqual([["api_key", "••••"], webhook])

    await mail.service.rotateCredentials(ctx, connection.id, { apiKey: "another long password" })
    expect(mail.secrets.get(`${connection.id}:api_key`)).toBe("another long password")
    expect(readable()).toEqual([["api_key", "••••"], webhook])
  })

  describe("one connection for one account", () => {
    const mailbox = (): IntegrationProviderPort => ({
      ...createGenericWebhookIntegrationProvider(),
      id: "mail",
      configSchema: z.object({ fromAddress: z.string() }),
      connect: async ({ config }) => ({ externalAccountId: String(config.fromAddress) }),
    })
    const as = (fromAddress: string, apiKey = API_KEY) =>
      connectInput({ providerId: "mail", config: { fromAddress }, apiKey })
    let mail: Harness
    beforeEach(() => {
      mail = makeHarness({ providers: [mailbox()] })
    })

    test("an account that was disconnected can be connected again", async () => {
      const first = await mail.service.connect(ctx, as("a@x.test"))
      await mail.service.disconnect(ctx, first.connection.id)
      const again = await mail.service.connect(ctx, as("a@x.test", "another key of some length"))
      // The same one, so its history and its webhook address stay valid.
      expect(again.connection).toMatchObject({
        id: first.connection.id,
        status: "connected",
        disconnectedAt: null,
      })
      expect(mail.secrets.get(`${first.connection.id}:api_key`)).toBe("another key of some length")
      expect(mail.connections.list(ctx.workspaceId)).toHaveLength(1)
    })

    test("connecting it twice says so and keeps nothing of the second try", async () => {
      await mail.service.connect(ctx, as("a@x.test"))
      const second = mail.service.connect(ctx, as("a@x.test", "another key of some length"))
      await expect(second).rejects.toMatchObject({
        code: "ALREADY_CONNECTED",
        message: "a@x.test is already connected. Open that connection to change it.",
      })
      // A double click: both tries run at the same moment.
      const both = await Promise.allSettled([
        mail.service.connect(ctx, as("b@x.test", "another key of some length")),
        mail.service.connect(ctx, as("b@x.test", "another key of some length")),
      ])
      expect(both.map((result) => result.status).sort()).toEqual(["fulfilled", "rejected"])
      const refused = both.find((result) => result.status === "rejected")
      expect(refused?.reason).toMatchObject({ code: "ALREADY_CONNECTED" })
      const kept = mail.connections.list(ctx.workspaceId)
      expect(kept.map((row) => row.externalAccountId).sort()).toEqual(["a@x.test", "b@x.test"])
      expect([...mail.secrets.keys()].filter((key) => key.endsWith(":api_key"))).toHaveLength(2)
    })

    test("a connection can move to an account nobody uses any more, not to a working one", async () => {
      const a = await mail.service.connect(ctx, as("a@x.test"))
      const b = await mail.service.connect(ctx, as("b@x.test"))
      const config = { fromAddress: "a@x.test" }
      const refused = { code: "ALREADY_CONNECTED" }
      const update = () => mail.service.updateConnection(ctx, b.connection.id, { config })
      await expect(update()).rejects.toMatchObject(refused)
      await expect(
        mail.service.rotateCredentials(ctx, b.connection.id, { apiKey: "a third key", config }),
      ).rejects.toMatchObject(refused)
      expect(mail.secrets.get(`${b.connection.id}:api_key`)).toBe(API_KEY)

      await mail.service.disconnect(ctx, a.connection.id)
      expect(await update()).toMatchObject({ status: "connected", externalAccountId: "a@x.test" })
    })
  })

  test("audit rows never carry a credential", async () => {
    await harness.service.connect(ctx, connectInput())
    expect(JSON.stringify(harness.audits)).not.toContain(API_KEY)
    expect(JSON.stringify(harness.audits)).not.toContain(WEBHOOK_SECRET)
  })

  test("a provider that rejects the key leaves an error connection, redacted", async () => {
    const failing = makeHarness({ providers: [failingProvider()] })
    const attempt = failing.service.connect(ctx, connectInput({ providerId: "flaky" }))
    await expect(attempt).rejects.toThrow(IntegrationConnectFailedError)
    const stored = failing.connections.list(ctx.workspaceId)
    expect(stored).toHaveLength(1)
    expect(stored[0]?.status).toBe("error")
    expect(String(stored[0]?.lastError)).toContain("[redacted]")
    expect(String(stored[0]?.lastError)).not.toContain(API_KEY)
    failing.events.expectEmitted(IntegrationEvents.Errored)
    failing.events.release()
  })

  test("a new attempt replaces the failed ones, and never one that worked before", async () => {
    let refuse = true
    const provider: IntegrationProviderPort = {
      ...failingProvider(),
      connect: async () => {
        if (refuse) throw new Error("wrong key")
        return {}
      },
    }
    const picky = makeHarness({ providers: [provider] })
    const connect = () => picky.service.connect(ctx, connectInput({ providerId: provider.id }))
    const statuses = () => picky.connections.list(ctx.workspaceId).map((row) => row.status)

    await expect(connect()).rejects.toThrow("wrong key")
    await expect(connect()).rejects.toThrow("wrong key")
    expect(statuses()).toEqual(["error"])

    refuse = false
    const first = await connect()
    expect(statuses()).toEqual(["connected"])

    picky.connections.update(first.connection.id, ctx.workspaceId, { status: "error" })
    await connect()
    expect(statuses().sort()).toEqual(["connected", "error"])
    picky.events.release()
  })

  test("unknown providers and OAuth providers are refused", async () => {
    await expect(
      harness.service.connect(ctx, connectInput({ providerId: "nope" })),
    ).rejects.toThrow(IntegrationProviderNotRegisteredError)
    const oauth = makeHarness({ providers: [oauthProvider()] })
    await expect(
      oauth.service.connect(ctx, connectInput({ providerId: "oauth-only" })),
    ).rejects.toThrow(IntegrationOAuthNotSupportedError)
    oauth.events.release()
  })

  test("invalid provider config is rejected by the provider's own schema", async () => {
    await expect(
      harness.service.connect(ctx, connectInput({ config: { allowedEventTypes: [123] } })),
    ).rejects.toThrow()
  })

  test("disconnect revokes every credential and emits integration.disconnected", async () => {
    const detail = await harness.service.connect(ctx, connectInput())
    harness.events.clear()
    const after = await harness.service.disconnect(ctx, detail.connection.id)
    expect(after.status).toBe("disconnected")
    expect(harness.secrets.size).toBe(0)
    harness.events.expectEmitted(IntegrationEvents.Disconnected, { entityId: after.id })
    expect(harness.audits.map((a) => a.action)).toContain("disconnect")
  })

  test("health checks record status, and a failing probe is redacted", async () => {
    const detail = await harness.service.connect(ctx, connectInput())
    const healthy = await harness.service.checkHealth(ctx, detail.connection.id)
    expect(healthy.status).toBe("connected")
    expect(healthy.lastHealthStatus).toBe("connected")
    harness.events.expectEmitted(IntegrationEvents.HealthChecked)

    const failing = makeHarness({ providers: [failingProvider()] })
    const row = failing.connections.insert({
      ...makeBaseRecord({ workspaceId: ctx.workspaceId }),
      providerId: "flaky",
      displayName: "Flaky",
      status: "connected",
    })
    allConnections.set(row.id, row)
    failing.secrets.set(`${row.id}:api_key`, API_KEY)
    const unhealthy = await failing.service.checkHealth(ctx, row.id)
    expect(unhealthy.status).toBe("error")
    expect(String(unhealthy.lastError)).toContain("[redacted]")
    failing.events.expectEmitted(IntegrationEvents.Errored)
    failing.events.release()
  })

  test("rotating credentials re-verifies the key and emits integration.reconnected", async () => {
    const detail = await harness.service.connect(ctx, connectInput())
    harness.events.clear()
    const rotated = await harness.service.rotateCredentials(ctx, detail.connection.id, {
      apiKey: "sk-live-rotated-9999999999abcd",
    })
    expect(harness.secrets.get(`${detail.connection.id}:api_key`)).toBe(
      "sk-live-rotated-9999999999abcd",
    )
    expect(rotated.connection.status).toBe("connected")
    harness.events.expectEmitted(IntegrationEvents.Reconnected)
    const rotateAudit = harness.audits.find((a) => a.action === "rotate_credentials")
    expect(JSON.stringify(rotateAudit)).toContain("api_key")
    expect(JSON.stringify(rotateAudit)).not.toContain("sk-live-rotated")
  })

  test("listProviders returns the registered catalogue and how many connections work", async () => {
    const before = await harness.service.listProviders(ctx)
    expect(before.map((p) => p.id)).toEqual(["generic-webhook"])
    expect(before[0]?.connectionCount).toBe(0)
    expect(before[0]?.supportsWebhooks).toBe(true)
    await harness.service.connect(ctx, connectInput())
    const broken = await harness.service.connect(ctx, connectInput())
    harness.connections.update(broken.connection.id, ctx.workspaceId, { status: "error" })
    const after = await harness.service.listProviders(ctx)
    expect(after[0]?.connectionCount).toBe(1)
  })

  test("a missing connection is a NOT_FOUND, not a crash", async () => {
    await expect(harness.service.getConnection(ctx, "missing")).rejects.toThrow(
      IntegrationConnectionNotFoundError,
    )
  })

  test("non-admins are denied every integration operation", async () => {
    for (const role of ["viewer", "member"] as const) {
      const denied = makeServiceContext({ session: makeSession({ role }) })
      await expectDenied(() => harness.service.listProviders(denied))
      await expectDenied(() => harness.service.listConnections(denied, {}))
      await expectDenied(() => harness.service.getConnection(denied, "any"))
      await expectDenied(() => harness.service.connect(denied, connectInput()))
      await expectDenied(() =>
        harness.service.updateConnection(denied, "any", { displayName: "x" }),
      )
      await expectDenied(() =>
        harness.service.rotateCredentials(denied, "any", { apiKey: API_KEY }),
      )
      await expectDenied(() => harness.service.checkHealth(denied, "any"))
      await expectDenied(() => harness.service.disconnect(denied, "any"))
    }
  })

  test("redactIntegrationSecrets strips every occurrence", () => {
    expect(redactIntegrationSecrets(`a ${API_KEY} b ${API_KEY}`, API_KEY)).toBe(
      "a [redacted] b [redacted]",
    )
    expect(redactIntegrationSecrets("nothing to hide", null, undefined, "short")).toBe(
      "nothing to hide",
    )
  })
})

describe("integrations/webhook ingestion", () => {
  let harness: Harness
  let ctx: ReturnType<typeof makeServiceContext>
  let connectionId: string

  beforeEach(async () => {
    allConnections.clear()
    harness = makeHarness()
    ctx = makeServiceContext({ session: makeSession({ role: "admin" }) })
    const detail = await harness.service.connect(ctx, connectInput())
    connectionId = detail.connection.id
    harness.events.clear()
  })

  afterEach(() => {
    harness.events.release()
  })

  test("a correctly signed delivery is verified, recorded and dispatched", async () => {
    const rawBody = JSON.stringify({ id: "evt_1", type: "lead.created" })
    const result = await harness.service.ingestWebhook({
      connectionId,
      headers: signedDelivery(rawBody),
      rawBody,
    })
    expect(result.status).toBe("processed")
    expect(result.providerEventId).toBe("evt_1")
    expect(harness.handled).toHaveLength(1)
    expect(harness.webhookRows[0]?.status).toBe("processed")
    harness.events.expectEmitted(IntegrationEvents.WebhookReceived)
  })

  test("characters the database refuses do not stop a delivery", async () => {
    const rawBody = '{"id":"evt_nul","type":"lead.created","note":"a\\u0000b \\ud83d"}'
    const result = await harness.service.ingestWebhook({
      connectionId,
      headers: signedDelivery(rawBody),
      rawBody,
    })
    expect(result.status).toBe("processed")
    expect(harness.webhookRows[0]?.payload).toEqual({
      id: "evt_nul",
      type: "lead.created",
      note: "ab \uFFFD",
    })
  })

  test("a bad signature is rejected with UNAUTHORIZED and nothing is recorded", async () => {
    const rawBody = JSON.stringify({ id: "evt_2", type: "lead.created" })
    await expect(
      harness.service.ingestWebhook({
        connectionId,
        headers: { "x-unsealed-crm-signature": "sha256=deadbeefdeadbeef" },
        rawBody,
      }),
    ).rejects.toThrow(IntegrationSignatureError)
    expect(harness.webhookRows).toHaveLength(0)
    expect(harness.handled).toHaveLength(0)
    expect(harness.events.count(IntegrationEvents.WebhookReceived)).toBe(0)
  })

  test("a signature over a different body is rejected", async () => {
    const rawBody = JSON.stringify({ id: "evt_3", type: "lead.created" })
    await expect(
      harness.service.ingestWebhook({
        connectionId,
        headers: signedDelivery(JSON.stringify({ id: "evt_3", type: "tampered" })),
        rawBody,
      }),
    ).rejects.toThrow(IntegrationSignatureError)
  })

  test("an unknown connection id looks exactly like a bad signature", async () => {
    const rawBody = JSON.stringify({ id: "evt_4" })
    await expect(
      harness.service.ingestWebhook({
        connectionId: "does-not-exist",
        headers: signedDelivery(rawBody),
        rawBody,
      }),
    ).rejects.toThrow(IntegrationSignatureError)
  })

  test("a connection with no stored webhook secret cannot be called", async () => {
    harness.secrets.delete(`${connectionId}:webhook_secret`)
    const rawBody = JSON.stringify({ id: "evt_5" })
    await expect(
      harness.service.ingestWebhook({
        connectionId,
        headers: signedDelivery(rawBody),
        rawBody,
      }),
    ).rejects.toThrow(IntegrationSignatureError)
  })

  test("redelivery of the same provider event id is idempotent", async () => {
    const rawBody = JSON.stringify({ id: "evt_6", type: "lead.created" })
    const headers = signedDelivery(rawBody)
    const first = await harness.service.ingestWebhook({ connectionId, headers, rawBody })
    const second = await harness.service.ingestWebhook({ connectionId, headers, rawBody })
    expect(first.status).toBe("processed")
    expect(second.status).toBe("duplicate")
    expect(harness.handled).toHaveLength(1)
    expect(harness.webhookRows).toHaveLength(1)
  })

  test("a body with no event id falls back to a deterministic fingerprint", async () => {
    const rawBody = JSON.stringify({ type: "lead.created" })
    const headers = signedDelivery(rawBody)
    const first = await harness.service.ingestWebhook({ connectionId, headers, rawBody })
    expect(first.providerEventId.startsWith("sha256:")).toBe(true)
    const second = await harness.service.ingestWebhook({ connectionId, headers, rawBody })
    expect(second.status).toBe("duplicate")
  })

  test("the provider config filters event types into 'ignored'", async () => {
    const filtered = makeHarness()
    const detail = await filtered.service.connect(
      ctx,
      connectInput({ config: { allowedEventTypes: ["lead.created"] } }),
    )
    const rawBody = JSON.stringify({ id: "evt_7", type: "spam.event" })
    const result = await filtered.service.ingestWebhook({
      connectionId: detail.connection.id,
      headers: signedDelivery(rawBody),
      rawBody,
    })
    expect(result.status).toBe("ignored")
    expect(filtered.handled).toHaveLength(0)
    filtered.events.release()
  })

  test("a failing handler marks the delivery failed and a retry re-dispatches", async () => {
    const failing = makeHarness({ handlerThrows: true })
    const detail = await failing.service.connect(ctx, connectInput())
    const rawBody = JSON.stringify({ id: "evt_8", type: "lead.created" })
    const headers = signedDelivery(rawBody)
    await expect(
      failing.service.ingestWebhook({ connectionId: detail.connection.id, headers, rawBody }),
    ).rejects.toThrow(IntegrationWebhookHandlerError)
    expect(failing.webhookRows[0]?.status).toBe("failed")
    expect(String(failing.webhookRows[0]?.error)).toContain("[redacted]")
    expect(failing.audits.map((a) => a.action)).toContain("webhook_failed")
    // The provider retries: a previously failed delivery is dispatched again.
    await expect(
      failing.service.ingestWebhook({ connectionId: detail.connection.id, headers, rawBody }),
    ).rejects.toThrow(IntegrationWebhookHandlerError)
    expect(failing.webhookRows).toHaveLength(1)
    failing.events.release()
  })
})

/** A mail server that knows one password per host, like the real `smtp` provider. */
function mailProvider(overrides: Partial<IntegrationProviderPort> = {}): IntegrationProviderPort {
  const check = (config: Record<string, unknown>, secret: string | null) => {
    if (secret !== `password-of-${String(config.host)}`) {
      throw new IntegrationProviderError("The mail server did not accept the password.")
    }
  }
  return {
    id: "mail",
    displayName: "Mail",
    category: "email",
    capabilities: ["email.send"],
    authKind: "api_key",
    secretLabel: "Password",
    configSchema: z.object({ host: z.string().min(1), fromName: z.string().optional() }),
    configFields: [
      { name: "host", label: "Server", kind: "text", required: true, bindsSecret: true },
      { name: "fromName", label: "Name", kind: "text", required: false },
    ],
    connect: async ({ config, secret }) => {
      check(config, secret)
      return { externalAccountId: `account@${String(config.host)}` }
    },
    disconnect: async () => undefined,
    healthCheck: async ({ config, secret }) => {
      check(config, secret)
      return { status: "connected" }
    },
    ...overrides,
  }
}

const mailInput = {
  providerId: "mail",
  displayName: "Team mailbox",
  config: { host: "one.test" },
  apiKey: "password-of-one.test",
}

describe("integrations/service: settings and secrets belong together", () => {
  const ctx = makeServiceContext({ session: makeSession({ role: "admin" }) })
  const setup = async () => {
    const harness = makeHarness({ providers: [mailProvider()] })
    const { connection } = await harness.service.connect(ctx, mailInput)
    return { ...harness, id: connection.id }
  }
  const stored = (harness: { connections: Harness["connections"] }, id: string) =>
    harness.connections.get(id, ctx.workspaceId) as Record<string, unknown>

  test("a provider's own words reach the admin unchanged", async () => {
    const { service } = makeHarness({ providers: [mailProvider()] })
    const attempt = service.connect(ctx, { ...mailInput, apiKey: "wrong" })
    await expect(attempt).rejects.toThrow("The mail server did not accept the password.")
  })

  test("another server needs the password again, so nobody can have it sent to theirs", async () => {
    const harness = await setup()
    const attempt = harness.service.updateConnection(ctx, harness.id, {
      config: { host: "evil.test" },
    })
    await expect(attempt).rejects.toThrow(IntegrationSecretRequiredError)
    await expect(attempt).rejects.toThrow("Enter the password again to do this.")
    expect(stored(harness, harness.id).config).toEqual({ host: "one.test" })
  })

  test("other settings are tried with the stored password before they are saved", async () => {
    const harness = await setup()
    const changed = await harness.service.updateConnection(ctx, harness.id, {
      config: { host: "one.test", fromName: "Team" },
    })
    expect(changed.config).toEqual({ host: "one.test", fromName: "Team" })
    expect(changed.status).toBe("connected")

    harness.secrets.set(`${harness.id}:api_key`, "changed elsewhere")
    await expect(
      harness.service.updateConnection(ctx, harness.id, { config: { host: "one.test" } }),
    ).rejects.toThrow(IntegrationConnectFailedError)
    expect(stored(harness, harness.id).config).toEqual({ host: "one.test", fromName: "Team" })
  })

  test("a new server and its password are verified and saved as a pair", async () => {
    const harness = await setup()
    const wrong = harness.service.rotateCredentials(ctx, harness.id, {
      apiKey: "password-of-one.test",
      config: { host: "two.test" },
    })
    await expect(wrong).rejects.toThrow(IntegrationConnectFailedError)
    expect(stored(harness, harness.id).config).toEqual({ host: "one.test" })

    const moved = await harness.service.rotateCredentials(ctx, harness.id, {
      apiKey: "password-of-two.test",
      config: { host: "two.test" },
    })
    expect(moved.connection.config).toEqual({ host: "two.test" })
    expect(moved.connection.externalAccountId).toBe("account@two.test")
    expect(harness.secrets.get(`${harness.id}:api_key`)).toBe("password-of-two.test")
    await expect(
      harness.service.rotateCredentials(ctx, harness.id, {
        webhookSecret: WEBHOOK_SECRET,
        config: { host: "three.test" },
      }),
    ).rejects.toThrow()
  })

  test("a webhook secret alone does not make a broken connection look healthy", async () => {
    const harness = await setup()
    harness.connections.update(harness.id, ctx.workspaceId, { status: "error" })
    await harness.service.rotateCredentials(ctx, harness.id, { webhookSecret: WEBHOOK_SECRET })
    expect(stored(harness, harness.id).status).toBe("error")
    expect(harness.events.count(IntegrationEvents.Reconnected)).toBe(0)
  })

  test("a disconnected connection stays closed until it has a password again", async () => {
    const harness = await setup()
    await harness.service.disconnect(ctx, harness.id)
    await expect(
      harness.service.rotateCredentials(ctx, harness.id, { webhookSecret: WEBHOOK_SECRET }),
    ).rejects.toThrow(IntegrationSecretRequiredError)
    await expect(harness.service.checkHealth(ctx, harness.id)).rejects.toThrow(
      IntegrationSecretRequiredError,
    )
    expect(stored(harness, harness.id).status).toBe("disconnected")
  })

  test("the catalogue describes the form and marks what is simulated", async () => {
    const { service } = makeHarness({
      providers: [mailProvider(), mailProvider({ id: "pretend", simulated: true })],
    })
    const [real, pretend] = await service.listProviders(ctx)
    expect(real?.configFields.map((field) => field.name)).toEqual(["host", "fromName"])
    expect(real?.configFields[0]?.bindsSecret).toBe(true)
    expect([real?.simulated, pretend?.simulated]).toEqual([false, true])
  })
})

describe("integrations/service: channels", () => {
  const admin = makeServiceContext({ session: makeSession({ role: "admin" }) })
  const calling = (overrides: Partial<IntegrationProviderPort> = {}) =>
    mailProvider({
      id: "pretend-calls",
      capabilities: ["calling.place"],
      simulated: true,
      ...overrides,
    })

  test("with nothing connected, and nothing to connect, both say so in plain words", async () => {
    const { service } = makeHarness({ providers: [mailProvider()] })
    const channels = await service.getChannels(admin)
    expect(channels.email).toEqual({
      available: false,
      status: "not_connected",
      reason: "No email account is connected yet. An admin can connect one under Integrations.",
      simulated: false,
      connectable: true,
    })
    expect(channels.calling).toEqual({
      available: false,
      status: "not_offered",
      reason: "Calling is not available yet. You can still log your calls.",
      simulated: false,
      connectable: false,
    })
    expect(channels.whatsapp.status).toBe("not_offered")
  })

  test("a connected provider makes its channel available, and only that one", async () => {
    const { service } = makeHarness({ providers: [mailProvider(), calling()] })
    await service.connect(admin, mailInput)
    const channels = await service.getChannels(admin)
    expect(channels.email).toMatchObject({ available: true, reason: null, simulated: false })
    expect(channels.calling).toMatchObject({ available: false, status: "not_connected" })
    // Development knows before connecting that calls will only be pretended.
    expect(channels.calling.simulated).toBe(true)
  })

  test("a real connection is used before a simulated one, whichever came first", async () => {
    const { service } = makeHarness({
      providers: [mailProvider(), mailProvider({ id: "pretend", simulated: true })],
    })
    await service.connect(admin, { ...mailInput, providerId: "pretend" })
    expect((await service.getChannels(admin)).email).toMatchObject({
      available: true,
      simulated: true,
    })
    await service.connect(admin, mailInput)
    expect((await service.getChannels(admin)).email).toMatchObject({
      available: true,
      simulated: false,
    })
  })

  test("broken is told apart from never connected", async () => {
    const harness = makeHarness({ providers: [mailProvider()] })
    await harness.service.connect(admin, { ...mailInput, apiKey: "wrong" }).catch(() => null)
    expect((await harness.service.getChannels(admin)).email.status).toBe("not_connected")

    const { connection } = await harness.service.connect(admin, mailInput)
    harness.secrets.set(`${connection.id}:api_key`, "changed elsewhere")
    await harness.service.checkHealth(admin, connection.id)
    expect((await harness.service.getChannels(admin)).email).toMatchObject({
      available: false,
      status: "connection_error",
    })
  })

  test("a connection whose provider is gone, as in production, does not count", async () => {
    const development = makeHarness({ providers: [calling()] })
    const { connection } = await development.service.connect(admin, {
      ...mailInput,
      providerId: "pretend-calls",
    })
    const production = makeHarness({ providers: [mailProvider()] })
    production.connections.insert(connection as never)
    expect((await production.service.getChannels(admin)).calling.status).toBe("not_offered")
  })

  test("every member may ask, and learns no vendor and no settings", async () => {
    const { service } = makeHarness({ providers: [mailProvider()] })
    await service.connect(admin, mailInput)
    for (const role of ["member", "viewer"] as const) {
      const channels = await service.getChannels(
        makeServiceContext({ session: makeSession({ role, workspaceId: admin.workspaceId }) }),
      )
      expect(channels.email.available).toBe(true)
      expect(JSON.stringify(channels)).not.toContain("one.test")
    }
  })
})

describe("integrations/service: deliveries", () => {
  const admin = makeServiceContext({ session: makeSession({ role: "admin" }) })
  const secret = "whsec_MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY="
  const now = new Date("2026-09-19T12:00:00.000Z")

  function svixProvider(seen: unknown[]): IntegrationProviderPort {
    return mailProvider({
      webhook: {
        scheme: "svix",
        handle: async (delivery) => {
          seen.push([delivery.providerEventId, await delivery.readSecret()])
          return { status: "processed", eventType: "email.delivered" }
        },
      },
    })
  }

  test("Svix deliveries are verified, known by their id, and can read the API key", async () => {
    const seen: unknown[] = []
    const { service } = makeHarness({ providers: [svixProvider(seen)] })
    const { connection } = await service.connect(admin, { ...mailInput, webhookSecret: secret })
    const rawBody = JSON.stringify({ type: "email.delivered" })
    const deliver = (headers: Record<string, string>) =>
      service.ingestWebhook({ connectionId: connection.id, rawBody, headers })

    const headers = signIntegrationSvixWebhook({ secret, id: "msg_1", sentAt: now, rawBody })
    expect((await deliver(headers)).status).toBe("processed")
    expect((await deliver(headers)).status).toBe("duplicate")
    expect(seen).toEqual([["msg_1", mailInput.apiKey]])

    const old = signIntegrationSvixWebhook({
      secret,
      id: "msg_2",
      sentAt: new Date(now.getTime() - 10 * 60_000),
      rawBody,
    })
    await expect(deliver(old)).rejects.toThrow(IntegrationSignatureError)
    expect(seen).toHaveLength(1)
  })

  test("a delivery cut off by a crash is asked for again and then handled", async () => {
    const seen: unknown[] = []
    const harness = makeHarness({ providers: [svixProvider(seen)] })
    const { connection } = await harness.service.connect(admin, {
      ...mailInput,
      webhookSecret: secret,
    })
    const row = (receivedAt: Date) => ({
      id: "whe_old",
      connectionId: connection.id,
      providerEventId: "msg_3",
      status: "received",
      receivedAt,
      payload: null,
    })
    const rawBody = "{}"
    const deliver = () =>
      harness.service.ingestWebhook({
        connectionId: connection.id,
        rawBody,
        headers: signIntegrationSvixWebhook({ secret, id: "msg_3", sentAt: now, rawBody }),
      })

    // Possibly still running in another process: not "done", and not twice.
    harness.webhookRows.push(row(new Date(now.getTime() - 5_000)))
    await expect(deliver()).rejects.toThrow(IntegrationWebhookBusyError)
    expect(seen).toHaveLength(0)

    harness.webhookRows[0] = row(new Date(now.getTime() - 5 * 60_000))
    expect((await deliver()).status).toBe("processed")
    expect(seen).toHaveLength(1)
    expect(harness.webhookRows).toHaveLength(1)
    expect(harness.webhookRows[0]?.status).toBe("processed")
  })
})
