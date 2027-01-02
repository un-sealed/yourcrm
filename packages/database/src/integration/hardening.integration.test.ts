import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import postgres from "postgres"
import { closeDb, getDb, type Database } from "../client"
import { MIGRATIONS_DIR, runMigrations } from "../migrate"
import { createBookingLinksRepository } from "../repositories/booking-links-repository"
import { createCompaniesRepository } from "../repositories/companies-repository"
import { createDealsRepository } from "../repositories/deals-repository"
import { createFilesRepository } from "../repositories/files-repository"
import { createInvoicesRepository } from "../repositories/invoices-repository"
import { createPipelinesRepository } from "../repositories/pipelines-repository"
import { createPortalRepository } from "../repositories/portal-repository"
import { createQuotesRepository } from "../repositories/quotes-repository"
import {
  createMigratedDatabase,
  createScratchDatabase,
  TEST_DATABASE_URL,
  type ScratchDatabase,
} from "./scratch-database"

/** What migrations 0440 and 0441 promise: wider limits and references that hold. */
describe.skipIf(!TEST_DATABASE_URL)("production hardening (integration)", () => {
  const WS = randomUUID()
  const OTHER_WS = randomUUID()
  let database: ScratchDatabase
  let admin: postgres.Sql
  let db: Database

  beforeAll(async () => {
    database = await createMigratedDatabase()
    admin = postgres(database.url, { max: 1 })
    db = getDb(database.url)
    await admin`
      INSERT INTO workspaces (id, name, slug)
      VALUES (${WS}, 'A', 'hardening-a'), (${OTHER_WS}, 'B', 'hardening-b')`
  })
  afterAll(async () => {
    await closeDb()
    await admin?.end({ timeout: 5 })
    await database?.drop()
  })

  test("a file above 2 GB can be recorded", async () => {
    const sizeBytes = 5 * 1024 ** 3
    const file = await createFilesRepository().reserveUpload(
      db,
      WS,
      { fileName: "site-video.mp4", storageKey: `${WS}/x/site-video.mp4`, sizeBytes },
      undefined,
      { limitBytes: null, discardAfter: new Date() },
    )
    expect(file?.sizeBytes).toBe(sizeBytes)
  })

  test("amounts above 21 million are stored, paid and totalled for the customer", async () => {
    // 50 billion rupiah, about 3 million US dollars.
    const unitAmountCents = 5_000_000_000_000
    const personId = randomUUID()
    const invoice = await createInvoicesRepository().create(db, WS, {
      number: "INV-1",
      status: "sent",
      currency: "IDR",
      personId,
      lineItems: [{ description: "Crane", quantity: 3, unitAmountCents }],
    })
    await createInvoicesRepository().recordPayment(db, WS, invoice.id, {
      amountCents: unitAmountCents,
    })
    const quote = await createQuotesRepository().create(db, WS, {
      number: "Q-1",
      status: "sent",
      personId,
      discountType: "fixed",
      discountValue: unitAmountCents,
      lineItems: [{ description: "Crane", quantity: 3, unitAmountCents }],
    })
    expect(quote.discountValue).toBe(unitAmountCents)

    const portal = createPortalRepository()
    const scope = { workspaceId: WS, personIds: [personId], companyIds: [] }
    expect((await portal.listInvoices(db, scope)).data[0]?.totalCents).toBe(3 * unitAmountCents)
    expect(await portal.sumInvoicePayments(db, scope, invoice.id)).toBe(unitAmountCents)
    expect((await portal.listQuotes(db, scope)).data[0]?.subtotalCents).toBe(3 * unitAmountCents)
  })

  test("a deal only accepts a live pipeline and stage of its own workspace", async () => {
    const [deals, pipelines] = [createDealsRepository(), createPipelinesRepository()]
    const stages = [{ name: "New" }]
    const own = await pipelines.create(db, WS, { name: "Sales", stages })
    const foreign = await pipelines.create(db, OTHER_WS, { name: "Theirs", stages })
    const removed = await pipelines.create(db, WS, { name: "Old", stages })
    await admin`UPDATE pipelines SET deleted_at = now() WHERE id = ${removed.pipeline.id}`

    const deal = await deals.create(db, WS, { name: "Deal", pipelineId: own.pipeline.id })
    for (const pipelineId of [
      foreign.pipeline.id,
      removed.pipeline.id,
      randomUUID(),
      "not-an-id",
    ]) {
      const refused = { code: "NOT_FOUND", message: "pipeline not found" }
      await expect(deals.create(db, WS, { name: "Deal", pipelineId })).rejects.toMatchObject(
        refused,
      )
      await expect(deals.update(db, WS, deal.id, { pipelineId })).rejects.toMatchObject(refused)
    }
    const stage = "proposal"
    for (const stageId of [foreign.stages[0]?.id, randomUUID(), "not-an-id"]) {
      await expect(deals.changeStage(db, WS, deal.id, { stage, stageId })).rejects.toMatchObject({
        code: "NOT_FOUND",
        message: "pipeline stage not found",
      })
    }
    const stageId = own.stages[0]?.id
    expect(await deals.changeStage(db, WS, deal.id, { stage, stageId })).toMatchObject({ stageId })

    await admin`DELETE FROM pipelines WHERE id = ${own.pipeline.id}`
    expect(await deals.findById(db, WS, deal.id)).toMatchObject({ pipelineId: null, stageId: null })
  })

  test("a company only accepts a live parent of its own workspace", async () => {
    const companies = createCompaniesRepository()
    const parent = await companies.create(db, WS, { name: "Holding" })
    const foreign = await companies.create(db, OTHER_WS, { name: "Theirs" })
    const child = await companies.create(db, WS, { name: "Shop", parentCompanyId: parent.id })
    for (const parentCompanyId of [foreign.id, randomUUID(), "not-an-id"]) {
      await expect(companies.update(db, WS, child.id, { parentCompanyId })).rejects.toMatchObject({
        code: "NOT_FOUND",
        message: "parent company not found",
      })
    }
    await admin`DELETE FROM companies WHERE id = ${parent.id}`
    expect(await companies.findById(db, WS, child.id)).toMatchObject({ parentCompanyId: null })
  })

  test("of two people booking the same slot, one gets it and the other is told it is taken", async () => {
    const links = createBookingLinksRepository()
    const ownerId = randomUUID()
    await admin`INSERT INTO users (id, email) VALUES (${ownerId}, 'host@example.com')`
    await admin`INSERT INTO memberships (workspace_id, user_id) VALUES (${WS}, ${ownerId})`
    const link = await links.create(db, WS, {
      ownerId,
      slug: "Intro-Call",
      title: "Intro call",
      durationMinutes: 30,
    })
    expect((await links.findActiveBySlug(db, "intro-call"))?.bookingLink.id).toBe(link.id)
    const book = (inviteeName: string) =>
      links.createBooking(db, WS, link.id, {
        startsAt: new Date("2027-03-01T09:00:00Z"),
        endsAt: new Date("2027-03-01T09:30:00Z"),
        inviteeName,
        inviteeEmail: `${inviteeName}@example.com`,
        inviteeTimezone: "UTC",
      })
    const results = await Promise.allSettled(["ana", "ben", "cleo", "dan"].map(book))
    const refused = results.flatMap((result) =>
      result.status === "rejected" ? [(result.reason as { code?: string }).code] : [],
    )
    expect(refused).toEqual(["BOOKING_SLOT_TAKEN", "BOOKING_SLOT_TAKEN", "BOOKING_SLOT_TAKEN"])
  })

  test("upgrading clears references to nothing and leaves the records alone", async () => {
    const old = await createScratchDatabase()
    const before0440 = mkdtempSync(join(tmpdir(), "unsealed-migrations-"))
    const sql = postgres(old.url, { max: 1, onnotice: () => {} })
    try {
      for (const file of readdirSync(MIGRATIONS_DIR).filter((name) => name < "0440")) {
        copyFileSync(join(MIGRATIONS_DIR, file), join(before0440, file))
      }
      await runMigrations(old.url, { migrationsDir: before0440, log: () => {} })
      await sql`INSERT INTO workspaces (id, name, slug) VALUES (${WS}, 'A', 'a'), (${OTHER_WS}, 'B', 'b')`
      const [own] =
        await sql`INSERT INTO pipelines (workspace_id, name) VALUES (${WS}, 'Sales') RETURNING id`
      const [foreign] =
        await sql`INSERT INTO pipelines (workspace_id, name) VALUES (${OTHER_WS}, 'B') RETURNING id`
      await sql`
        INSERT INTO deals (workspace_id, name, pipeline_id, stage_id, updated_at) VALUES
          (${WS}, 'good', ${own?.id}, NULL, '2026-01-01'),
          (${WS}, 'lost', ${randomUUID()}, ${randomUUID()}, '2026-01-01'),
          (${WS}, 'foreign', ${foreign?.id}, NULL, '2026-01-01')`
      await sql`INSERT INTO companies (workspace_id, name, parent_company_id) VALUES (${WS}, 'Shop', ${randomUUID()})`

      const log: string[] = []
      await runMigrations(old.url, { log: (line) => log.push(line) })

      const deals =
        await sql`SELECT name, pipeline_id, stage_id, updated_at = '2026-01-01' AS untouched FROM deals ORDER BY name`
      expect([...deals]).toEqual([
        { name: "foreign", pipeline_id: null, stage_id: null, untouched: true },
        { name: "good", pipeline_id: own?.id, stage_id: null, untouched: true },
        { name: "lost", pipeline_id: null, stage_id: null, untouched: true },
      ])
      const companies = await sql`SELECT name, parent_company_id FROM companies`
      expect([...companies]).toEqual([{ name: "Shop", parent_company_id: null }])
      expect(log.join("\n")).toContain("2 deal(s) named a pipeline that does not exist")
    } finally {
      await sql.end({ timeout: 5 })
      await old.drop()
      rmSync(before0440, { recursive: true })
    }
  }, 60_000)
})
