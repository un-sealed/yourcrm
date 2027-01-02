import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import postgres from "postgres"
import { closeDb, getDb, type Database } from "../client"
import { MIGRATIONS_DIR, runMigrations } from "../migrate"
import {
  BookingSlotTakenError,
  createBookingLinksRepository,
} from "../repositories/booking-links-repository"
import {
  createMigratedDatabase,
  createScratchDatabase,
  TEST_DATABASE_URL,
  type ScratchDatabase,
} from "./scratch-database"

/** Who gets a time when several visitors want it, and whose link is open at all. */
describe.skipIf(!TEST_DATABASE_URL)("booking slots (integration)", () => {
  const repo = createBookingLinksRepository()
  let database: ScratchDatabase
  let admin: postgres.Sql
  let db: Database
  let workspaceId: string
  let owner: string

  const at = (time: string) => new Date(`2031-03-03T${time}:00.000Z`)

  const addLink = (ownerId = owner) =>
    repo.create(db, workspaceId, {
      ownerId,
      slug: `link-${randomUUID()}`,
      title: "Call",
      durationMinutes: 30,
    })

  const book = (linkId: string, from: string, to: string, who = "visitor") =>
    repo.createBooking(db, workspaceId, linkId, {
      startsAt: at(from),
      endsAt: at(to),
      inviteeName: who,
      inviteeEmail: `${who}@example.com`,
      inviteeTimezone: "UTC",
    })

  async function race(bookings: (() => Promise<unknown>)[]) {
    const results = await Promise.allSettled(bookings.map((start) => start()))
    const lost = results.filter((r) => r.status === "rejected")
    for (const { reason } of lost) expect(reason).toBeInstanceOf(BookingSlotTakenError)
    return { won: results.length - lost.length, lost: lost.length }
  }

  beforeAll(async () => {
    database = await createMigratedDatabase()
    admin = postgres(database.url, { max: 1 })
    db = getDb(database.url)
  })
  beforeEach(async () => {
    workspaceId = randomUUID()
    owner = randomUUID()
    await admin`INSERT INTO workspaces (id, name, slug) VALUES (${workspaceId}, 'A', ${workspaceId})`
    await admin`INSERT INTO users (id, email) VALUES (${owner}, ${`${owner}@example.com`})`
    await admin`INSERT INTO memberships (workspace_id, user_id) VALUES (${workspaceId}, ${owner})`
  })
  afterAll(async () => {
    await closeDb()
    await admin?.end({ timeout: 5 })
    await database?.drop()
  })

  test("20 visitors want the same time at once: one gets it", async () => {
    const link = await addLink()
    const visitors = Array.from({ length: 20 }, (_, i) => () => {
      return book(link.id, "10:00", "10:30", `visitor-${i}`)
    })
    expect(await race(visitors)).toEqual({ won: 1, lost: 19 })
  })

  test("two links of one person, and times that only overlap: still one meeting", async () => {
    const [first, second] = [await addLink(), await addLink()]
    const outcome = await race([
      () => book(first.id, "10:00", "10:30"),
      () => book(second.id, "10:00", "10:30"),
      () => book(first.id, "10:15", "10:45"),
      () => book(second.id, "09:45", "10:15"),
    ])
    // 10:15-10:45 and 09:45-10:15 touch without overlapping, so both may win.
    const rows = await admin<{ starts_at: Date; ends_at: Date }[]>`
      SELECT starts_at, ends_at FROM bookings WHERE host_id = ${owner} ORDER BY starts_at`
    expect(rows.length).toBe(outcome.won)
    rows.reduce((previous, row) => {
      expect(row.starts_at.getTime()).toBeGreaterThanOrEqual(previous.ends_at.getTime())
      return row
    })
  })

  test("back-to-back meetings and other people's meetings do not get in the way", async () => {
    const colleague = randomUUID()
    const [link, other] = [await addLink(), await addLink(colleague)]
    await book(link.id, "10:00", "10:30")
    await book(link.id, "10:30", "11:00")
    await book(other.id, "10:00", "10:30")
  })

  test("a cancelled booking frees its time", async () => {
    const link = await addLink()
    const booking = await book(link.id, "10:00", "10:30")
    await repo.cancelBooking(db, workspaceId, booking.id)
    await book(link.id, "10:00", "10:30")
  })

  test("everything the database would refuse counts as busy, and every meeting of the owner", async () => {
    const [link, other] = [await addLink(), await addLink()]
    await book(link.id, "08:00", "08:30")
    await book(other.id, "09:00", "09:30")
    const addEvent = async (from: string, to: string, ownerId: string | null, status: string) => {
      const [row] = await admin<{ id: string }[]>`
        INSERT INTO calendar_events (workspace_id, title, start_at, end_at, owner_id, status)
        VALUES (${workspaceId}, 'x', ${at(from)}, ${at(to)}, ${ownerId}, ${status}) RETURNING id`
      return row?.id ?? ""
    }
    await addEvent("10:00", "11:00", owner, "confirmed")
    await addEvent("11:00", "12:00", owner, "cancelled")
    await addEvent("12:00", "13:00", randomUUID(), "confirmed")
    for (const [from, to, answer] of [
      ["13:00", "14:00", "accepted"],
      ["14:00", "15:00", "declined"],
    ] as const) {
      const eventId = await addEvent(from, to, randomUUID(), "confirmed")
      await admin`
        INSERT INTO calendar_event_attendees (workspace_id, event_id, user_id, response_status)
        VALUES (${workspaceId}, ${eventId}, ${owner}, ${answer})`
    }

    const busy = await repo.listBusyIntervals(
      db,
      workspaceId,
      { id: link.id, ownerId: owner },
      at("00:00"),
      at("23:00"),
    )
    const times = busy.map((b) => `${b.startAt.toISOString().slice(11, 16)} ${b.sameLink}`).sort()
    expect(times).toEqual(["08:00 true", "09:00 false", "10:00 false", "13:00 false"])
  })

  test("a link stops working when its owner leaves, and works again when they return", async () => {
    const link = await addLink()
    const open = async () => (await repo.findActiveBySlug(db, link.slug)) !== null
    expect(await open()).toBe(true)
    await admin`UPDATE memberships SET deleted_at = now() WHERE user_id = ${owner}`
    expect(await open()).toBe(false)
    await admin`UPDATE memberships SET deleted_at = NULL WHERE user_id = ${owner}`
    expect(await open()).toBe(true)
    await admin`UPDATE users SET deleted_at = now() WHERE id = ${owner}`
    expect(await open()).toBe(false)
  })
})

describe.skipIf(!TEST_DATABASE_URL)("0550 on a database in use (integration)", () => {
  test("keeps meetings that already overlap and guards the others", async () => {
    const database = await createScratchDatabase()
    const before = mkdtempSync(join(tmpdir(), "unsealed-crm-before-0550-"))
    const sql = postgres(database.url, { max: 1, onnotice: () => {} })
    try {
      for (const file of readdirSync(MIGRATIONS_DIR)) {
        if (file.endsWith(".sql") && file < "0550") {
          copyFileSync(join(MIGRATIONS_DIR, file), join(before, file))
        }
      }
      await runMigrations(database.url, { migrationsDir: before, log: () => {} })
      const [workspace, owner] = [randomUUID(), randomUUID()]
      await sql`INSERT INTO workspaces (id, name, slug) VALUES (${workspace}, 'A', 'a')`
      const addLink = async (slug: string) => {
        const [row] = await sql<{ id: string }[]>`
          INSERT INTO booking_links (workspace_id, owner_id, slug, title, duration_minutes)
          VALUES (${workspace}, ${owner}, ${slug}, 'Call', 30) RETURNING id`
        return row?.id ?? ""
      }
      const addBooking = async (link: string, name: string, days: number, status: string) => {
        await sql`
          INSERT INTO bookings (workspace_id, booking_link_id, starts_at, ends_at, invitee_name,
            invitee_email, invitee_timezone, status)
          VALUES (${workspace}, ${link}, date_trunc('day', now()) + ${days} * interval '1 day',
            date_trunc('day', now()) + ${days} * interval '1 day' + interval '30 minutes',
            ${name}, 'a@example.com', 'UTC', ${status})`
      }
      const [first, second] = [await addLink("first"), await addLink("second")]
      await addBooking(first, "first come", 5, "confirmed")
      await addBooking(second, "same time, later", 5, "confirmed")
      await addBooking(first, "cancelled", 6, "cancelled")
      await addBooking(second, "free time", 6, "confirmed")
      await addBooking(first, "long ago", -30, "confirmed")

      await runMigrations(database.url, { log: () => {} })
      const rows = await sql<{ name: string; host_id: string | null; status: string }[]>`
        SELECT invitee_name AS name, host_id, status FROM bookings ORDER BY invitee_name`
      expect(rows.map((r) => [r.name, r.host_id === owner, r.status])).toEqual([
        ["cancelled", false, "cancelled"],
        ["first come", true, "confirmed"],
        ["free time", true, "confirmed"],
        ["long ago", false, "confirmed"],
        ["same time, later", false, "confirmed"],
      ])
    } finally {
      await sql.end({ timeout: 5 })
      rmSync(before, { recursive: true, force: true })
      await database.drop()
    }
  }, 60_000)
})
