import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import postgres from "postgres"
import { closeDb, getDb, type Database } from "../client"
import { createMarketingRecipientsRepository } from "../repositories/marketing-repository"
import { createMigratedDatabase, TEST_DATABASE_URL, type ScratchDatabase } from "./scratch-database"

/**
 * Claiming the recipients of a campaign, on a real database. The statement is
 * written by hand and ends in `RETURNING *`: only a real driver shows in which
 * shape the rows come back. They once came back as `person_id`, every recipient
 * had an undefined `personId`, and no campaign could be sent.
 */
describe.skipIf(!TEST_DATABASE_URL)("campaign recipients (integration)", () => {
  const WS = randomUUID()
  const OTHER_WS = randomUUID()
  const campaignId = randomUUID()
  const people = Array.from({ length: 30 }, () => randomUUID())
  const recipients = createMarketingRecipientsRepository()
  let database: ScratchDatabase
  let admin: postgres.Sql
  let db: Database

  beforeAll(async () => {
    database = await createMigratedDatabase()
    admin = postgres(database.url, { max: 1 })
    db = getDb(database.url)
    const segmentId = randomUUID()
    await admin`
      INSERT INTO workspaces (id, name, slug)
      VALUES (${WS}, 'A', 'recipients-a'), (${OTHER_WS}, 'B', 'recipients-b')`
    await admin`
      INSERT INTO people ${admin(people.map((id) => ({ id, workspace_id: WS, first_name: "P" })))}`
    await admin`
      INSERT INTO marketing_consents ${admin(
        people.map((id) => ({
          workspace_id: WS,
          person_id: id,
          marketing_consent: true,
          unsubscribe_token: randomUUID(),
        })),
      )}`
    await admin`
      INSERT INTO marketing_segments (id, workspace_id, name) VALUES (${segmentId}, ${WS}, 'All')`
    await admin`
      INSERT INTO campaigns (id, workspace_id, name, subject, segment_id)
      VALUES (${campaignId}, ${WS}, 'News', 'Hello', ${segmentId})`
    await recipients.prepareRecipients(db, {
      workspaceId: WS,
      campaignId,
      segmentFilter: { type: "group", id: "root", combinator: "and", children: [] },
    })
  })
  afterAll(async () => {
    await closeDb()
    await admin?.end({ timeout: 5 })
    await database?.drop()
  })

  test("workers claim different people, and every row says who it is for", async () => {
    const claim = () => recipients.claimBatch(db, { workspaceId: WS, campaignId, limit: 10 })
    const claimed = (await Promise.all([claim(), claim(), claim()])).flat()

    expect(claimed.map((row) => row.personId).sort()).toEqual([...people].sort())
    for (const row of claimed) {
      expect(row).toMatchObject({ workspaceId: WS, campaignId, status: "sending", sentAt: null })
      expect(row.claimedAt).toBeInstanceOf(Date)
    }
    expect(await claim()).toEqual([])
  })

  test("only the workspace of a recipient can mark it as sent", async () => {
    const [row] = await admin`SELECT id FROM campaign_recipients LIMIT 1`
    const id = String(row?.id)
    expect(await recipients.markSent(db, OTHER_WS, id, null)).toBeNull()
    expect((await recipients.markSent(db, WS, id, null))?.status).toBe("sent")
  })
})
