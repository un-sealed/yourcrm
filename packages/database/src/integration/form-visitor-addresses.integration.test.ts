import { describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import postgres from "postgres"
import { runMigrations } from "../migrate"
import { createDatabaseBefore, TEST_DATABASE_URL } from "./scratch-database"

/** 0551: the address of a form visitor can be computed back from what was stored. */
describe.skipIf(!TEST_DATABASE_URL)("0551 on a database in use (integration)", () => {
  test("clears the stored hashes and their copies in saved events, and nothing else", async () => {
    const database = await createDatabaseBefore("0551")
    const sql = postgres(database.url, { max: 1, onnotice: () => {} })
    try {
      const [ws, form, flow, agent, hook] = Array.from({ length: 5 }, () => randomUUID())
      const event = (name: string, ipHash: unknown) => ({
        event: name,
        after: { ipHash, submitterEmail: "ada@example.com", values: { note: "ipHash" } },
      })
      const sent = JSON.stringify(event("form.submitted", "0123456789abcdef"))
      const other = JSON.stringify(event("person.created", "0123456789abcdef"))
      await sql`INSERT INTO workspaces (id, name, slug) VALUES (${ws!}, 'A', 'a')`
      await sql`INSERT INTO forms (id, workspace_id, name, public_id) VALUES (${form!}, ${ws!}, 'F', 'f')`
      await sql`INSERT INTO form_submissions (workspace_id, form_id, ip_hash, submitter_email)
        VALUES (${ws!}, ${form!}, '0123456789abcdef', 'ada@example.com')`
      await sql`INSERT INTO workflows (id, workspace_id, name, trigger_event)
        VALUES (${flow!}, ${ws!}, 'W', 'form.submitted')`
      await sql`INSERT INTO workflow_runs (workspace_id, workflow_id, trigger_event_id, trigger_event, trigger_payload)
        VALUES (${ws!}, ${flow!}, 'e1', 'form.submitted', ${sent}::text::jsonb)`
      await sql`INSERT INTO ai_agents (id, workspace_id, name, instructions) VALUES (${agent!}, ${ws!}, 'A', 'x')`
      await sql`INSERT INTO ai_agent_runs (workspace_id, agent_id, trigger_type, trigger_event_id, trigger_payload)
        VALUES (${ws!}, ${agent!}, 'event', 'e1', ${sent}::text::jsonb)`
      await sql`INSERT INTO webhook_subscriptions (id, workspace_id, name, target_url, event_names, secret_ciphertext, secret_iv, secret_auth_tag)
        VALUES (${hook!}, ${ws!}, 'H', 'https://example.com', '["form.submitted"]', 'a', 'b', 'c')`
      await sql`INSERT INTO webhook_deliveries (workspace_id, subscription_id, event_id, event_name, body)
        VALUES (${ws!}, ${hook!}, 'e1', 'form.submitted', ${sent}),
          (${ws!}, ${hook!}, 'e2', 'person.created', ${other})`
      await sql`INSERT INTO audit_events (workspace_id, action, object, after)
        VALUES (${ws!}, 'submit', 'form_submission', ${sent}::text::jsonb->'after'),
          (${ws!}, 'create', 'person', ${other}::text::jsonb->'after')`

      await runMigrations(database.url, { log: () => {} })

      expect([...(await sql`SELECT ip_hash, submitter_email FROM form_submissions`)]).toEqual([
        { ip_hash: null, submitter_email: "ada@example.com" },
      ])
      const kept = { submitterEmail: "ada@example.com", values: { note: "ipHash" } }
      for (const table of ["workflow_runs", "ai_agent_runs"]) {
        const [run] = await sql`SELECT trigger_payload->'after' AS after FROM ${sql(table)}`
        expect(run?.after).toEqual(kept)
      }
      const bodies = await sql<{ body: string }[]>`
        SELECT body FROM webhook_deliveries ORDER BY event_id`
      expect(JSON.parse(bodies[0]?.body ?? "{}").after).toEqual({ ...kept, ipHash: null })
      expect(bodies[1]?.body).toBe(other)

      const logged = await sql<{ object: string; after: unknown }[]>`
        SELECT object, after FROM audit_events ORDER BY object`
      expect([...logged]).toEqual([
        { object: "form_submission", after: kept },
        { object: "person", after: JSON.parse(other).after },
      ])
      // The log is closed again.
      await expect(Promise.resolve(sql`UPDATE audit_events SET action = 'x'`)).rejects.toThrow(
        "append-only",
      )
    } finally {
      await sql.end({ timeout: 5 })
      await database.drop()
    }
  }, 60_000)
})
