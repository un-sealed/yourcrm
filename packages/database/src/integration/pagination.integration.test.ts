import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import postgres from "postgres"
import { closeDb, getDb, type Database } from "../client"
import { createAuditLogReader } from "../repositories/compliance-repository"
import { createDealsRepository } from "../repositories/deals-repository"
import { createNotificationsRepository } from "../repositories/notifications-repository"
import { createPeopleRepository } from "../repositories/people-repository"
import { createPortalRepository } from "../repositories/portal-repository"
import { createUnifiedInboxRepository } from "../repositories/unified-inbox-repository"
import { createMigratedDatabase, TEST_DATABASE_URL, type ScratchDatabase } from "./scratch-database"

/**
 * Following `nextCursor` to the end has to return every row exactly once.
 *
 * The rows are inserted by one statement, so they all carry the same
 * timestamp: the case an import produces, and the one where a cursor that
 * only remembers the time (or remembers it in milliseconds) loses rows.
 */
describe.skipIf(!TEST_DATABASE_URL)("cursor pagination against Postgres", () => {
  const WS_A = randomUUID()
  const WS_B = randomUUID()
  const USER = randomUUID()
  const PERSON = randomUUID()
  const ROWS = 23
  let database: ScratchDatabase
  let admin: postgres.Sql
  let db: Database

  beforeAll(async () => {
    database = await createMigratedDatabase()
    admin = postgres(database.url, { max: 1 })
    db = getDb(database.url)
    await admin`
      INSERT INTO workspaces (id, name, slug)
      VALUES (${WS_A}, 'A', 'paging-a'), (${WS_B}, 'B', 'paging-b')`
    for (const workspaceId of [WS_A, WS_B]) {
      await admin`
        INSERT INTO people (workspace_id, first_name, last_name)
        SELECT ${workspaceId}, 'Person', n::text FROM generate_series(1, ${ROWS}) n`
      // Every third deal has no amount and no close date; amounts repeat.
      await admin`
        INSERT INTO deals (workspace_id, name, amount, expected_close_date)
        SELECT ${workspaceId}, 'Deal ' || (n % 5),
               CASE WHEN n % 3 = 0 THEN NULL ELSE (n % 4) * 100 END,
               CASE WHEN n % 3 = 0 THEN NULL ELSE DATE '2027-01-01' + n % 4 END
        FROM generate_series(1, ${ROWS}) n`
      await admin`
        INSERT INTO notifications (workspace_id, user_id, type, title, read_at)
        SELECT ${workspaceId}, ${USER}, 'mention', 'N' || n, CASE WHEN n % 2 = 0 THEN now() END
        FROM generate_series(1, ${ROWS}) n`
      await admin`
        INSERT INTO audit_events (workspace_id, source, action, object)
        SELECT ${workspaceId}, 'user', 'update', 'person' FROM generate_series(1, ${ROWS}) n`
      await admin`
        INSERT INTO invoices (workspace_id, number, status, person_id)
        SELECT ${workspaceId}, 'INV-' || n, 'sent', ${PERSON} FROM generate_series(1, ${ROWS}) n`
      await admin`
        INSERT INTO email_threads (workspace_id, subject, normalized_subject, last_message_at)
        SELECT ${workspaceId}, 'S' || n, 's' || n, now() FROM generate_series(1, ${ROWS}) n`
    }
  })
  afterAll(async () => {
    await closeDb()
    await admin.end({ timeout: 5 })
    await database.drop()
  })

  const sorted = (ids: readonly string[]) => [...ids].sort()

  type Page = { data: readonly object[]; pagination: { nextCursor: string | null } }

  async function idsOf(table: string, workspaceId: string): Promise<string[]> {
    const rows =
      await admin`SELECT id::text FROM ${admin(table)} WHERE workspace_id = ${workspaceId}`
    return rows.map((row) => String(row.id)).sort()
  }

  async function readAll(
    fetchPage: (cursor: string | undefined) => Promise<Page>,
    idOf: (row: object) => string = (row) => (row as { id: string }).id,
  ): Promise<string[]> {
    const ids: string[] = []
    let cursor: string | undefined
    for (let pages = 0; pages < 20; pages += 1) {
      const page: Page = await fetchPage(cursor)
      ids.push(...page.data.map(idOf))
      if (page.pagination.nextCursor === null) return ids
      cursor = page.pagination.nextCursor
    }
    throw new Error(`no last page after ${ids.length} rows`)
  }

  for (const order of ["asc", "desc"] as const) {
    test(`a list built on the base repository, ${order}`, async () => {
      const people = createPeopleRepository()
      const ids = await readAll((cursor) =>
        people.search(db, { workspaceId: WS_A, limit: 5, order, cursor }),
      )
      expect(ids).toHaveLength(ROWS)
      expect(sorted(ids)).toEqual(await idsOf("people", WS_A))
    })

    test(`deals by every sort column, ${order}, in the same order as one long page`, async () => {
      const deals = createDealsRepository()
      for (const sort of ["name", "amount", "expectedCloseDate", "createdAt"]) {
        const whole = await deals.search(db, { workspaceId: WS_A, limit: 200, order, sort })
        const ids = await readAll((cursor) =>
          deals.search(db, { workspaceId: WS_A, limit: 4, order, sort, cursor }),
        )
        expect(ids, sort).toEqual(whole.data.map((deal) => deal.id))
        expect(sorted(ids), sort).toEqual(await idsOf("deals", WS_A))
      }
    })
  }

  test("notifications, unread ones first", async () => {
    const notifications = createNotificationsRepository()
    const whole = await notifications.list(db, { workspaceId: WS_A, userId: USER, limit: 200 })
    const ids = await readAll((cursor) =>
      notifications.list(db, { workspaceId: WS_A, userId: USER, limit: 4, cursor }),
    )
    expect(ids).toEqual(whole.data.map((row) => row.id))
    expect(sorted(ids)).toEqual(await idsOf("notifications", WS_A))
    const firstRead = whole.data.findIndex((row) => row.readAt !== null)
    expect(whole.data.slice(firstRead).every((row) => row.readAt !== null)).toBe(true)
  })

  test("the audit log", async () => {
    const audit = createAuditLogReader()
    const ids = await readAll((cursor) => audit.list(db, WS_A, { limit: 4, cursor }))
    expect(ids).toHaveLength(ROWS)
    expect(sorted(ids)).toEqual(await idsOf("audit_events", WS_A))
  })

  test("invoices in the customer portal", async () => {
    const portal = createPortalRepository()
    const scope = { workspaceId: WS_A, personIds: [PERSON], companyIds: [] }
    for (const order of ["asc", "desc"] as const) {
      const ids = await readAll((cursor) =>
        portal.listInvoices(db, scope, { limit: 4, order, cursor }),
      )
      expect(sorted(ids)).toEqual(await idsOf("invoices", WS_A))
      expect(new Set(ids).size).toBe(ROWS)
    }
  })

  test("the unified inbox", async () => {
    const inbox = createUnifiedInboxRepository()
    const ids = await readAll(
      (cursor) =>
        inbox.listItems(db, {
          workspaceId: WS_A,
          channels: ["email"],
          scope: { kind: "all" },
          limit: 4,
          cursor,
        }),
      (row) => (row as { sourceId: string }).sourceId,
    )
    expect(ids).toHaveLength(ROWS)
    expect(sorted(ids)).toEqual(await idsOf("email_threads", WS_A))
  })

  test("a cursor that is not one of the workspace's rows gives an empty last page", async () => {
    const people = createPeopleRepository()
    const foreign = (await idsOf("people", WS_B))[0]
    for (const cursor of [foreign, randomUUID(), "abc"]) {
      const page = await people.search(db, { workspaceId: WS_A, limit: 5, cursor })
      expect(page).toEqual({ data: [], pagination: { nextCursor: null, limit: 5 } })
    }
  })
})
