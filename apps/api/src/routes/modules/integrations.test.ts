import { beforeEach, describe, expect, test } from "bun:test"
import { join } from "node:path"
import type { Session } from "@unsealed-crm/auth"
import { createSmtpEmailProvider } from "@unsealed-crm/crm/src/email"
import {
  createGenericWebhookIntegrationProvider,
  createIntegrationProviderCatalog,
  createIntegrationsService,
  signIntegrationWebhookBody,
  type IntegrationChannelState,
  type IntegrationConnectionRecord,
  type IntegrationCredentialMetadataRecord,
  type IntegrationProviderPort,
  type IntegrationsService,
  type IntegrationWebhookEventRecord,
} from "@unsealed-crm/crm/src/integrations"
import { createApiClient, createStore, makeBaseRecord, makeSession } from "@unsealed-crm/testing"
import type { BaseRecord } from "@unsealed-crm/validation"
import { Hono } from "hono"
import type { AppEnv } from "../../hono-env"
import { channelsEnvelope, createRoutes } from "./integrations"

const API_KEY = "sk-live-0123456789abcdef4f2a"
const WEBHOOK_SECRET = "whsec_0123456789abcdef0123456789"

type StoredConnection = BaseRecord & Record<string, unknown>

/**
 * Hermetic API test: the route factory takes a service, so tests inject the
 * real domain service over in-memory stores. Sessions ride a tiny test-only
 * middleware (role-accurate without touching the foundation auth hook).
 */
function makeFakeService(
  providers: IntegrationProviderPort[] = [createGenericWebhookIntegrationProvider()],
): IntegrationsService {
  const connections = createStore<StoredConnection>()
  const byId = new Map<string, StoredConnection>()
  const secrets = new Map<string, string>()
  const credentials = new Map<string, IntegrationCredentialMetadataRecord>()
  const webhookRows: IntegrationWebhookEventRecord[] = []
  const slot = (connectionId: string, kind: string) => `${connectionId}:${kind}`

  return createIntegrationsService({
    providers: createIntegrationProviderCatalog(providers),
    store: {
      list: async (workspaceId, query) => {
        const rows = connections
          .list(workspaceId)
          .filter((row) => !query.providerId || row.providerId === query.providerId)
          .filter((row) => !query.status || row.status === query.status)
        return {
          data: rows as unknown as IntegrationConnectionRecord[],
          pagination: { nextCursor: null, limit: query.limit ?? 25 },
        }
      },
      findById: async (workspaceId, id) =>
        connections.get(id, workspaceId) as IntegrationConnectionRecord | null,
      findForWebhook: async (id) =>
        (byId.get(id) as IntegrationConnectionRecord | undefined) ?? null,
      create: async (workspaceId, input, actorId) => {
        const row = connections.insert({
          ...makeBaseRecord({ workspaceId, createdBy: actorId, updatedBy: actorId }),
          ...input,
        })
        byId.set(row.id, row)
        return row as unknown as IntegrationConnectionRecord
      },
      update: async (workspaceId, id, patch) => {
        const row = connections.update(id, workspaceId, patch)
        if (row) byId.set(row.id, row)
        return (row as IntegrationConnectionRecord | null) ?? null
      },
      softDelete: async (workspaceId, id) => {
        connections.remove(id, workspaceId)
      },
    },
    credentials: {
      put: async (_workspaceId, input) => {
        secrets.set(slot(input.connectionId, input.kind), input.secret)
        const row: IntegrationCredentialMetadataRecord = {
          id: `cred_${input.connectionId}_${input.kind}`,
          connectionId: input.connectionId,
          kind: input.kind,
          hint: input.hint ?? `${input.secret.slice(0, 3)}…${input.secret.slice(-4)}`,
          scopes: [...(input.scopes ?? [])],
        }
        credentials.set(slot(input.connectionId, input.kind), row)
        return row
      },
      listMetadata: async (_workspaceId, connectionId) =>
        [...credentials.values()].filter((row) => row.connectionId === connectionId),
      readSecret: async (_workspaceId, connectionId, kind) =>
        secrets.get(slot(connectionId, kind)) ?? null,
      delete: async (_workspaceId, connectionId, kind) => {
        secrets.delete(slot(connectionId, kind))
        credentials.delete(slot(connectionId, kind))
      },
      deleteAll: async (_workspaceId, connectionId) => {
        for (const key of [...secrets.keys()]) {
          if (key.startsWith(`${connectionId}:`)) secrets.delete(key)
        }
        for (const key of [...credentials.keys()]) {
          if (key.startsWith(`${connectionId}:`)) credentials.delete(key)
        }
      },
    },
    webhooks: {
      find: async (_workspaceId, connectionId, providerEventId) =>
        webhookRows.find(
          (row) => row.connectionId === connectionId && row.providerEventId === providerEventId,
        ) ?? null,
      record: async (workspaceId, input) => {
        const row: IntegrationWebhookEventRecord = {
          id: `whe_${webhookRows.length + 1}`,
          workspaceId,
          connectionId: input.connectionId,
          providerId: input.providerId,
          providerEventId: input.providerEventId,
          eventType: input.eventType ?? null,
          status: "received",
          receivedAt: new Date(),
        }
        webhookRows.push(row)
        return row
      },
      mark: async (_workspaceId, id, status) => {
        const row = webhookRows.find((candidate) => candidate.id === id)
        if (row) row.status = status
      },
      list: async (_workspaceId, connectionId) =>
        webhookRows.filter((row) => row.connectionId === connectionId),
    },
    audit: async () => undefined,
  })
}

function makeTestApp(session: { current: Session | null }, service: IntegrationsService) {
  const app = new Hono<AppEnv>()
  app.use("*", async (c, next) => {
    c.set("session", session.current)
    await next()
  })
  app.route("/api/v1/integrations", createRoutes({ service }))
  return app
}

function connectBody(overrides: Record<string, unknown> = {}) {
  return {
    providerId: "generic-webhook",
    displayName: "Ops automation",
    config: { allowedEventTypes: [] },
    apiKey: API_KEY,
    webhookSecret: WEBHOOK_SECRET,
    ...overrides,
  }
}

/** The real SMTP provider with a mail server that accepts every login. */
function smtpService(): IntegrationsService {
  return makeFakeService([
    createSmtpEmailProvider({
      production: false,
      createClient: () => ({
        verify: async () => undefined,
        send: async () => ({ messageId: null, rejected: [] }),
        close: () => undefined,
      }),
    }),
  ])
}

function smtpBody() {
  return {
    providerId: "smtp",
    displayName: "Sales",
    apiKey: "mail password",
    config: {
      host: "mail.example.test",
      security: "starttls",
      username: "sales",
      fromAddress: "sales@example.test",
    },
  }
}

function unavailable(reason: string): IntegrationChannelState {
  return { available: false, status: "not_offered", reason, simulated: false, connectable: false }
}

function signed(rawBody: string) {
  return {
    "content-type": "application/json",
    "x-unsealed-crm-signature": signIntegrationWebhookBody({
      secret: WEBHOOK_SECRET,
      rawBody,
      algorithm: "sha256",
      prefix: "sha256=",
    }),
  }
}

describe("api/integrations", () => {
  let session: { current: Session | null }
  let service: IntegrationsService
  let owner: Session

  beforeEach(() => {
    owner = makeSession({ role: "owner" })
    session = { current: owner }
    service = makeFakeService()
  })

  test("unauthenticated requests get UNAUTHORIZED", async () => {
    session.current = null
    const api = createApiClient({ app: makeTestApp(session, service) })
    const res = await api.get("/api/v1/integrations")
    expect(res.status).toBe(401)
    res.expectError("UNAUTHORIZED")
  })

  test("non-admin members are forbidden, even for reads", async () => {
    for (const role of ["viewer", "member"] as const) {
      session.current = makeSession({ role })
      const api = createApiClient({ app: makeTestApp(session, service), session: session.current })
      for (const path of ["/api/v1/integrations", "/api/v1/integrations/providers"]) {
        const res = await api.get(path)
        expect(res.status).toBe(403)
        res.expectError("FORBIDDEN")
      }
      const denied = await api.post("/api/v1/integrations", connectBody())
      expect(denied.status).toBe(403)
      denied.expectError("FORBIDDEN")
    }
  })

  test("the provider catalogue lists registered providers", async () => {
    const api = createApiClient({ app: makeTestApp(session, service), session: owner })
    const res = await api.get("/api/v1/integrations/providers")
    const { data } = res.expectSuccess()
    expect(Array.isArray(data)).toBe(true)
    expect(JSON.stringify(data)).toContain("generic-webhook")
  })

  test("every member may ask which channels can be used; no vendor is named", async () => {
    session.current = makeSession({ role: "viewer" })
    const api = createApiClient({ app: makeTestApp(session, service), session: session.current })
    const res = await api.get("/api/v1/integrations/channels")
    expect(res.status).toBe(200)
    expect(channelsEnvelope.parse(res.body).data).toEqual({
      email: unavailable("Email is not available yet."),
      calling: unavailable("Calling is not available yet. You can still log your calls."),
      whatsapp: unavailable("WhatsApp is not available yet."),
    })

    session.current = null
    expect((await api.get("/api/v1/integrations/channels")).status).toBe(401)
  })

  test("a connected mail server makes email available", async () => {
    const api = createApiClient({ app: makeTestApp(session, smtpService()), session: owner })
    const before = await api.get("/api/v1/integrations/channels")
    expect(channelsEnvelope.parse(before.body).data.email).toEqual({
      available: false,
      status: "not_connected",
      reason: "No email account is connected yet. An admin can connect one under Integrations.",
      simulated: false,
      connectable: true,
    })

    const connected = await api.post("/api/v1/integrations", smtpBody())
    expect(connected.status).toBe(201)
    // Of a random key an admin may see the end. Of a password, nothing.
    const { credentials } = connected.expectSuccess().data as { credentials: { hint: string }[] }
    expect(credentials.map((credential) => credential.hint)).toEqual(["••••"])

    const after = await api.get("/api/v1/integrations/channels")
    expect(channelsEnvelope.parse(after.body).data.email).toMatchObject({
      available: true,
      status: "ready",
      reason: null,
    })
  })

  test("nobody can guess the passwords of a mail server through us", async () => {
    const app = makeTestApp(session, smtpService())
    const api = createApiClient({ app, session: owner })
    const connect = () => api.post("/api/v1/integrations", smtpBody())
    const { connection } = (await connect()).expectSuccess().data as { connection: { id: string } }
    for (let i = 0; i < 28; i += 1) expect((await connect()).status).toBe(409)
    // Every way to make this server log in somewhere counts.
    const path = `/api/v1/integrations/${connection.id}`
    expect((await api.post(`${path}/health`)).status).toBe(200)

    const limited = await connect()
    expect(limited.status).toBe(429)
    limited.expectError("RATE_LIMITED")
    expect(Number(limited.headers.get("retry-after"))).toBeWithin(1, 601)
    expect((await api.post(`${path}/health`)).status).toBe(429)
    expect((await api.post(`${path}/credentials`, { apiKey: "guess" })).status).toBe(429)
    expect((await api.patch(path, { config: smtpBody().config })).status).toBe(429)
    // Looking is not trying.
    expect((await api.get(path)).status).toBe(200)
  })

  test("wrong settings come back as sentences, each with its field", async () => {
    const api = createApiClient({ app: makeTestApp(session, smtpService()), session: owner })
    const res = await api.post("/api/v1/integrations", { ...smtpBody(), config: { port: "x" } })
    expect(res.status).toBe(400)
    const { error } = res.expectError("VALIDATION_ERROR")
    expect(error.message).toBe(
      "Enter the name of the mail server, such as smtp.example.com. " +
        "Enter a port number, usually 587. " +
        "Enter the address to send from, such as hello@example.com.",
    )
    expect(Object.keys((error.details as { fieldErrors: object }).fieldErrors)).toEqual([
      "host",
      "port",
      "fromAddress",
    ])
  })

  test("a password never follows a changed mail server on its own", async () => {
    const api = createApiClient({ app: makeTestApp(session, smtpService()), session: owner })
    const created = await api.post("/api/v1/integrations", smtpBody())
    const id = (created.expectSuccess().data as { connection: { id: string } }).connection.id
    const config = { ...smtpBody().config, host: "other.example.test" }

    const moved = await api.patch(`/api/v1/integrations/${id}`, { config })
    expect(moved.status).toBe(422)
    moved.expectError("SECRET_REQUIRED")

    const together = await api.post(`/api/v1/integrations/${id}/credentials`, {
      apiKey: "another password",
      config,
    })
    expect(together.status).toBe(200)
    expect(JSON.stringify(together.body)).toContain("other.example.test")
  })

  test("production offers no provider that only pretends to deliver", async () => {
    // In a process of its own: modules register while they are imported, and
    // this one imported them as a test run.
    const child = Bun.spawn(
      [
        process.execPath,
        "-e",
        `await import("./src/routes/modules/index")
         const { getIntegrationProviderRegistry } = await import("@unsealed-crm/integrations")
         const offered = getIntegrationProviderRegistry().list()
         console.log(JSON.stringify(offered.map(({ id, simulated }) => ({ id, simulated }))))`,
      ],
      {
        cwd: join(import.meta.dir, "../../.."),
        env: { ...process.env, NODE_ENV: "production" },
        stderr: "inherit",
      },
    )
    const offered = JSON.parse(await new Response(child.stdout).text()) as {
      id: string
      simulated?: boolean
    }[]
    expect(offered.map((provider) => provider.id).sort()).toEqual([
      "generic-webhook",
      "resend",
      "smtp",
    ])
    expect(offered.some((provider) => provider.simulated)).toBe(false)
  }, 30_000)

  test("connect returns 201 and never echoes the credentials", async () => {
    const api = createApiClient({ app: makeTestApp(session, service), session: owner })
    const res = await api.post("/api/v1/integrations", connectBody())
    expect(res.status).toBe(201)
    const body = JSON.stringify(res.expectSuccess())
    expect(body).not.toContain(API_KEY)
    expect(body).not.toContain(WEBHOOK_SECRET)
    expect(body).toContain("sk-…4f2a")
  })

  test("list, detail and disconnect round-trip without leaking a secret", async () => {
    const api = createApiClient({ app: makeTestApp(session, service), session: owner })
    const created = await api.post("/api/v1/integrations", connectBody())
    const detailId = (created.expectSuccess().data as { connection: { id: string } }).connection.id

    const list = await api.get("/api/v1/integrations")
    const listed = list.expectSuccess()
    expect(Array.isArray(listed.data)).toBe(true)
    expect(listed.pagination?.limit).toBe(25)
    expect(JSON.stringify(listed)).not.toContain(API_KEY)

    const detail = await api.get(`/api/v1/integrations/${detailId}`)
    expect(JSON.stringify(detail.expectSuccess())).not.toContain(API_KEY)

    const health = await api.post(`/api/v1/integrations/${detailId}/health`)
    expect((health.expectSuccess().data as { status: string }).status).toBe("connected")

    const removed = await api.delete(`/api/v1/integrations/${detailId}`)
    expect((removed.expectSuccess().data as { status: string }).status).toBe("disconnected")
  })

  test("an unknown connection is a 404 and an unknown provider a 404", async () => {
    const api = createApiClient({ app: makeTestApp(session, service), session: owner })
    const missing = await api.get("/api/v1/integrations/nope")
    expect(missing.status).toBe(404)
    missing.expectError("NOT_FOUND")

    const unknownProvider = await api.post(
      "/api/v1/integrations",
      connectBody({ providerId: "not-registered" }),
    )
    expect(unknownProvider.status).toBe(404)
  })

  test("invalid bodies are rejected with VALIDATION_ERROR", async () => {
    const api = createApiClient({ app: makeTestApp(session, service), session: owner })
    const missing = await api.post("/api/v1/integrations", connectBody({ apiKey: "" }))
    expect(missing.status).toBe(400)
    missing.expectError("VALIDATION_ERROR")

    const emptyPatch = await api.patch("/api/v1/integrations/any", {})
    expect(emptyPatch.status).toBe(400)
    emptyPatch.expectError("VALIDATION_ERROR")
  })

  test("a secret the provider refuses comes back with the provider's own sentence", async () => {
    const api = createApiClient({ app: makeTestApp(session, service), session: owner })
    const short = await api.post("/api/v1/integrations", connectBody({ apiKey: "tiny" }))
    expect(short.status).toBe(502)
    expect(short.expectError("INTEGRATION_CONNECT_FAILED").error.message).toContain(
      "at least 16 characters",
    )
  })

  test("the same event delivered twice at once is asked for again, not dropped", async () => {
    const started = Promise.withResolvers<void>()
    const finish = Promise.withResolvers<void>()
    const generic = createGenericWebhookIntegrationProvider()
    const slow = makeFakeService([
      {
        ...generic,
        webhook: generic.webhook && {
          ...generic.webhook,
          handle: async () => {
            started.resolve()
            await finish.promise
            return { status: "processed" }
          },
        },
      },
    ])
    const api = createApiClient({ app: makeTestApp(session, slow), session: owner })
    const created = await api.post("/api/v1/integrations", connectBody())
    const id = (created.expectSuccess().data as { connection: { id: string } }).connection.id
    const rawBody = JSON.stringify({ id: "evt_twice", type: "lead.created" })
    const deliver = () =>
      api.request(`/api/v1/integrations/${id}/webhook`, {
        method: "POST",
        headers: signed(rawBody),
        body: rawBody,
      })

    const first = deliver()
    await started.promise
    const second = await deliver()
    expect(second.status).toBe(503)
    second.expectError("WEBHOOK_BUSY")
    finish.resolve()
    expect((await first).status).toBe(202)
  })

  test("a correctly signed webhook is accepted without a session", async () => {
    const api = createApiClient({ app: makeTestApp(session, service), session: owner })
    const created = await api.post("/api/v1/integrations", connectBody())
    const id = (created.expectSuccess().data as { connection: { id: string } }).connection.id

    const rawBody = JSON.stringify({ id: "evt_1", type: "lead.created" })
    const anon = createApiClient({ app: makeTestApp(session, service), session: null })
    const res = await anon.request(`/api/v1/integrations/${id}/webhook`, {
      method: "POST",
      body: rawBody,
      headers: signed(rawBody),
    })
    expect(res.status).toBe(202)
    expect((res.expectSuccess().data as { status: string }).status).toBe("processed")

    // Replay of the same provider event id is idempotent.
    const replay = await anon.request(`/api/v1/integrations/${id}/webhook`, {
      method: "POST",
      body: rawBody,
      headers: signed(rawBody),
    })
    expect(replay.status).toBe(200)
    expect((replay.expectSuccess().data as { status: string }).status).toBe("duplicate")
  })

  test("a bad webhook signature is rejected with 401", async () => {
    const api = createApiClient({ app: makeTestApp(session, service), session: owner })
    const created = await api.post("/api/v1/integrations", connectBody())
    const id = (created.expectSuccess().data as { connection: { id: string } }).connection.id
    const rawBody = JSON.stringify({ id: "evt_2", type: "lead.created" })
    const anon = createApiClient({ app: makeTestApp(session, service), session: null })

    for (const headers of [
      { "content-type": "application/json", "x-unsealed-crm-signature": "sha256=deadbeef" },
      { "content-type": "application/json" },
      signed(JSON.stringify({ id: "evt_2", type: "different-body" })),
    ]) {
      const res = await anon.request(`/api/v1/integrations/${id}/webhook`, {
        method: "POST",
        body: rawBody,
        headers,
      })
      expect(res.status).toBe(401)
      res.expectError("UNAUTHORIZED")
    }
  })

  test("an unknown connection id on the webhook endpoint also gets 401", async () => {
    const rawBody = JSON.stringify({ id: "evt_3" })
    const anon = createApiClient({ app: makeTestApp(session, service), session: null })
    const res = await anon.request("/api/v1/integrations/unknown-id/webhook", {
      method: "POST",
      body: rawBody,
      headers: signed(rawBody),
    })
    expect(res.status).toBe(401)
    res.expectError("UNAUTHORIZED")
  })
})
