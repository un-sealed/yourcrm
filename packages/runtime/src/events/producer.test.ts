import { createEvent, EventBus, type DomainEvent } from "@unsealed-crm/events"
import { initObservability } from "@unsealed-crm/observability"
import { afterEach, describe, expect, test } from "bun:test"
import { attachEventPublisher } from "./producer"

const event = createEvent({
  event: "person.created",
  workspaceId: "ws",
  after: { firstName: "Ada", notes: "private" },
})

afterEach(() => initObservability({ service: "test" }))

/** A bus with the publisher on it, and what became of the events. */
function publisher(ports: { queue?: "away" | "broken"; storage?: "broken" } = {}) {
  const queued: DomainEvent[] = []
  const stored: DomainEvent[] = []
  const bus = new EventBus()
  const detach = attachEventPublisher(bus, {
    enqueue: async (sent) => {
      if (ports.queue === "broken") throw new Error("does not fit the schema")
      if (ports.queue === "away") return false
      queued.push(sent)
      return true
    },
    store: async (sent) => {
      if (ports.storage === "broken") throw new Error("no database")
      stored.push(sent)
    },
  })
  return { bus, queued, stored, detach }
}

describe("event publisher", () => {
  test("an event goes to the queue, and only there", async () => {
    const { bus, queued, stored, detach } = publisher()
    await bus.emit(event)
    expect(queued).toEqual([event])
    expect(stored).toEqual([])

    detach()
    await bus.emit(event)
    expect(queued).toHaveLength(1)
  })

  test("while the queue is away it waits in the database", async () => {
    const { bus, stored } = publisher({ queue: "away" })
    await bus.emit(event)
    expect(stored).toEqual([event])
  })

  test("long texts are shortened before they go anywhere", async () => {
    const { bus, queued } = publisher()
    await bus.emit(
      createEvent({
        event: "email.sent",
        workspaceId: "ws",
        after: { subject: "Hello", body: "x".repeat(500_000) },
      }),
    )
    expect(JSON.stringify(queued[0]).length).toBeLessThan(70_000)
    expect(queued[0]).toMatchObject({ after: { subject: "Hello" } })
  })

  test("whatever goes wrong, the write that caused the event still succeeds", async () => {
    const lines: string[] = []
    initObservability({ service: "test", write: (line) => lines.push(line) })

    await publisher({ queue: "away", storage: "broken" }).bus.emit(event)
    await publisher({ queue: "broken" }).bus.emit(event)

    expect(lines).toHaveLength(2)
    for (const line of lines) {
      expect(JSON.parse(line)).toMatchObject({
        level: "error",
        msg: "event_lost",
        event: "person.created",
        eventId: event.eventId,
        workspaceId: "ws",
      })
      // What it was about is nobody's business in a log.
      expect(line).not.toContain("Ada")
      expect(line).not.toContain("private")
    }
  })
})
