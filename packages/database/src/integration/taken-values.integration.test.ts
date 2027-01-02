import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import postgres from "postgres"
import { closeDb, getDb, type Database } from "../client"
import { createInvoicesRepository } from "../repositories/invoices-repository"
import { createProductsRepository } from "../repositories/products-repository"
import { createWorkspaceTeamRepository } from "../repositories/teams-repository"
import { TAKEN_VALUES, takenValueOf } from "../taken-values"
import { createMigratedDatabase, TEST_DATABASE_URL, type ScratchDatabase } from "./scratch-database"

/** That Postgres, the driver and drizzle together still say which rule was broken. */
describe.skipIf(!TEST_DATABASE_URL)("taken values (integration)", () => {
  const WS = randomUUID()
  let database: ScratchDatabase
  let admin: postgres.Sql
  let db: Database

  beforeAll(async () => {
    database = await createMigratedDatabase()
    admin = postgres(database.url, { max: 1 })
    db = getDb(database.url)
    await admin`INSERT INTO workspaces (id, name, slug) VALUES (${WS}, 'A', 'taken-values')`
  })
  afterAll(async () => {
    await closeDb()
    await admin?.end({ timeout: 5 })
    await database?.drop()
  })

  test("a deleted record gives its value back, or the message names something nobody can find", async () => {
    const rows = await admin<{ name: string }[]>`
      SELECT indexname AS name FROM pg_indexes
      WHERE schemaname = 'public' AND indexdef NOT LIKE '%deleted_at IS NULL%' ORDER BY indexname`
    expect(rows.map(({ name }) => name).filter((name) => name in TAKEN_VALUES)).toEqual([
      // Addresses visitors were given: they must never lead to something else.
      "booking_links_slug_uidx",
      "forms_public_id_uidx",
      // Coming back revives the old row.
      "memberships_workspace_id_user_id_key",
      "sequence_enrollments_person_uidx",
      "users_email_key",
      "workspaces_slug_key",
    ])
  })

  const cases: [string, () => Promise<unknown>][] = [
    [
      "name",
      () => createWorkspaceTeamRepository().create(db, WS, { name: "Sales", slug: "sales" }),
    ],
    ["sku", () => createProductsRepository().create(db, WS, { name: "Crane", sku: "CR-1" })],
    [
      "number",
      () =>
        createInvoicesRepository().create(db, WS, {
          number: "INV-1",
          lineItems: [{ description: "Crane", quantity: 1, unitAmountCents: 1 }],
        }),
    ],
  ]
  for (const [field, create] of cases) {
    test(`the second use of a ${field} is refused on that field`, async () => {
      await create()
      const err = await create().catch((e: unknown) => e)
      expect(takenValueOf(err)?.field).toBe(field)
    })
  }
})
