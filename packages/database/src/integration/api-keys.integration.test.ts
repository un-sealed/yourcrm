import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import postgres from "postgres"
import { withAuditApiKey, writeAudit } from "../audit"
import { closeDb, getDb, type Database } from "../client"
import { createApiWebhooksRepository, hashApiKey } from "../repositories/api-webhooks-repository"
import { createAuditLogReader } from "../repositories/compliance-repository"
import { createMigratedDatabase, TEST_DATABASE_URL, type ScratchDatabase } from "./scratch-database"

describe.skipIf(!TEST_DATABASE_URL)("API keys (integration)", () => {
  const WS = randomUUID()
  const USER = randomUUID()
  let database: ScratchDatabase
  let admin: postgres.Sql
  let db: Database

  beforeAll(async () => {
    database = await createMigratedDatabase()
    admin = postgres(database.url, { max: 1 })
    db = getDb(database.url)
    await admin`INSERT INTO workspaces (id, name, slug) VALUES (${WS}, 'A', 'api-keys')`
    await admin`INSERT INTO users (id, email, name) VALUES (${USER}, 'ada@example.com', 'Ada')`
    await admin`INSERT INTO memberships (workspace_id, user_id) VALUES (${WS}, ${USER})`
  })
  afterAll(async () => {
    await closeDb()
    await admin?.end({ timeout: 5 })
    await database?.drop()
  })

  test("the stored digest stays inside the lookup", async () => {
    const keys = createApiWebhooksRepository({} as never)
    const rawKey = `ucrm_sk_${"a".repeat(43)}`
    const created = await keys.createApiKey(
      db,
      WS,
      {
        name: "Website",
        role: "member",
        rawKey,
        keyPrefix: "ucrm_sk",
        lastFour: "aaaa",
        scope: "api",
      },
      USER,
    )
    const [stored] = await admin`SELECT key_hash FROM api_keys WHERE id = ${created.id}`
    expect(stored?.key_hash).toBe(hashApiKey(rawKey))
    const answers = [
      created,
      await keys.findApiKeyById(db, WS, created.id),
      (await keys.listApiKeys(db, { workspaceId: WS })).data[0],
      await keys.findApiKeyByRawKey(db, rawKey, new Date()),
      await keys.revokeApiKey(db, WS, created.id, USER),
    ]
    for (const answer of answers) {
      expect(answer).toMatchObject({ id: created.id, name: "Website", lastFour: "aaaa" })
      expect(Object.keys(answer ?? {})).not.toContain("keyHash")
    }
  })

  test("the audit log reads back the key next to the person who made it", async () => {
    const change = (action: string) =>
      writeAudit(db, { workspaceId: WS, actorId: USER, action, object: "person" })
    const key = { id: randomUUID(), name: "Website", hint: "ucrm_sk_…aaaa" }
    await withAuditApiKey(key, () => change("by-key"))
    await change("by-hand")
    const reader = createAuditLogReader()
    const { data } = await reader.list(db, WS)
    expect(data.map((row) => [row.action, row.actorName, row.apiKey])).toEqual([
      ["by-hand", "Ada", null],
      ["by-key", "Ada", key],
    ])
    expect(await reader.findById(db, WS, data[1]?.id ?? "")).toMatchObject({ apiKey: key })
  })

  test("the audit log names people who left, and nobody who was never a member", async () => {
    const [left, nameless] = [randomUUID(), randomUUID()]
    const [stranger, other] = [randomUUID(), randomUUID()]
    await admin`INSERT INTO workspaces (id, name, slug) VALUES (${other}, 'B', ${other})`
    await admin`INSERT INTO users (id, email, name) VALUES
      (${left}, 'left@example.com', 'Grace'), (${nameless}, 'nameless@example.com', NULL),
      (${stranger}, 'stranger@example.com', 'Eve')`
    await admin`INSERT INTO memberships (workspace_id, user_id, deleted_at) VALUES
      (${WS}, ${left}, now()), (${WS}, ${nameless}, NULL), (${other}, ${stranger}, NULL)`
    for (const actorId of [left, nameless, stranger]) {
      await writeAudit(db, { workspaceId: WS, actorId, action: "named", object: "person" })
    }
    const reader = createAuditLogReader()
    const { data } = await reader.list(db, WS, { action: "named" })
    expect(data.map((row) => [row.actorId, row.actorName])).toEqual([
      [stranger, null],
      [nameless, "nameless@example.com"],
      [left, "Grace"],
    ])
    for (const row of data) {
      expect(await reader.findById(db, WS, row.id)).toMatchObject({ actorName: row.actorName })
    }
  })
})
