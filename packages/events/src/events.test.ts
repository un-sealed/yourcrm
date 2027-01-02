import { describe, expect, test } from "bun:test"
import { EventBus } from "./bus"
import { createEvent, eventEnvelopeSchema } from "./envelope"
import { MAX_EVENT_BYTES, trimEvent } from "./trim"

describe("events", () => {
  test("envelope validates and carries workspace/actor", () => {
    const e = createEvent({ event: "person.created", workspaceId: "w1", actorId: "u1" })
    expect(eventEnvelopeSchema.safeParse(e).success).toBe(true)
  })

  test("bus delivers to matching + wildcard handlers", async () => {
    const bus = new EventBus()
    const seen: string[] = []
    bus.on("deal.won", async (e) => {
      seen.push(`exact:${e.event}`)
    })
    bus.on("*", async (e) => {
      seen.push(`wild:${e.event}`)
    })
    await bus.emit(createEvent({ event: "deal.won", workspaceId: "w" }))
    expect(seen).toContain("exact:deal.won")
    expect(seen).toContain("wild:deal.won")
  })

  test("every event has an id of its own", () => {
    const ids = Array.from({ length: 1_000 }, () => createEvent({ event: "a", workspaceId: "w" }))
    expect(new Set(ids.map((event) => event.eventId)).size).toBe(1_000)
    expect(ids[0]?.eventId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-/)
  })
})

describe("trimming", () => {
  const event = (after: unknown, before?: unknown) =>
    createEvent({
      event: "article.updated",
      workspaceId: "w",
      entityId: "a1",
      after,
      ...(before === undefined ? {} : { before }),
    })
  const weight = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length

  test("an event of normal size is passed on as it is", () => {
    const small = event({ title: "Hello", body: "x".repeat(5_000) })
    expect(trimEvent(small)).toBe(small)
  })

  test("only the long text of a large event is cut, and it says so", () => {
    const createdAt = new Date("2026-05-01T10:00:00Z")
    const fields = { id: "a1", status: "published", ownerId: "u1", amount: 12.5, createdAt }
    const large = event(
      { ...fields, body: "é".repeat(200_000), author: { name: "Ada", bio: "short" } },
      { ...fields, status: "draft" },
    )
    const trimmed = trimEvent(large)
    expect(weight(trimmed)).toBeLessThanOrEqual(MAX_EVENT_BYTES)
    expect(trimmed.after).toMatchObject({ ...fields, author: { name: "Ada", bio: "short" } })
    expect(trimmed.before).toEqual({ ...fields, status: "draft" })
    expect(trimmed.trimmed).toEqual(["after.body"])
    expect(eventEnvelopeSchema.parse(JSON.parse(JSON.stringify(trimmed))).trimmed).toEqual([
      "after.body",
    ])
    // The caller's own record is not touched.
    expect((large.after as { body: string }).body).toHaveLength(200_000)
  })

  test("an emoji is never cut in half, because Postgres refuses the event then", () => {
    for (const start of ["", "x"]) {
      const trimmed = trimEvent(event({ body: start + "😀".repeat(40_000) }))
      expect(trimmed.trimmed).toEqual(["after.body"])
      // Half of one is written as an escape, a whole one as itself.
      expect(JSON.stringify(trimmed)).not.toMatch(/\\ud[89a-f]/)
    }
  })

  test("attachments and long lists shrink until the event fits", () => {
    const trimmed = trimEvent(
      event({
        subject: "Offer",
        attachments: Array.from({ length: 300 }, (_, index) => ({
          name: `file-${index}.pdf`,
          content: "QUJD".repeat(3_000),
        })),
      }),
    )
    expect(weight(trimmed)).toBeLessThanOrEqual(MAX_EVENT_BYTES)
    const after = trimmed.after as { subject: string; attachments: { name: string }[] }
    expect(after.subject).toBe("Offer")
    expect(after.attachments[0]?.name).toBe("file-0.pdf")
    expect(trimmed.trimmed).toContain("after.attachments")
  })

  test("what cannot be made small enough is left out, the envelope stays", () => {
    const fields = Object.fromEntries(Array.from({ length: 9_000 }, (_, i) => [`field_${i}`, i]))
    const large = event(fields)
    const trimmed = trimEvent(large)
    expect(trimmed).toMatchObject({ eventId: large.eventId, entityId: "a1", trimmed: ["after"] })
    expect(trimmed.after).toBeUndefined()
  })
})
