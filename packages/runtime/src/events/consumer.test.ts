import { createEvent } from "@unsealed-crm/events"
import { describe, expect, test } from "bun:test"
import { createEventConsumer, type EventSubscriber } from "./consumer"

const event = createEvent({ event: "deal.won", workspaceId: "ws" })

function subscriber(name: string, failures = 0) {
  const seen: string[] = []
  const handle: EventSubscriber["handle"] = async ({ eventId }) => {
    seen.push(eventId)
    if (seen.length <= failures) throw new Error(`${name} failed`)
  }
  return { name, handle, seen }
}

describe("event consumer", () => {
  test("one that fails neither stops the others nor makes them see the event again", async () => {
    const good = subscriber("good")
    const bad = subscriber("bad", 1)
    const last = subscriber("last")
    const consume = createEventConsumer([good, bad, last])

    const first = await consume(event)
    expect(first.failed).toEqual(["bad"])
    expect(first.done.sort()).toEqual(["good", "last"])

    const second = await consume(event, first.done)
    expect(second.failed).toEqual([])
    expect(second.done.sort()).toEqual(["bad", "good", "last"])
    expect([good, bad, last].map(({ seen }) => seen.length)).toEqual([1, 2, 1])
  })

  test("one that throws without a promise counts as failed too", async () => {
    const consume = createEventConsumer([
      {
        name: "sync",
        handle: () => {
          throw new Error("at once")
        },
      },
    ])
    expect(await consume(event)).toEqual({ done: [], failed: ["sync"] })
  })

  test("two with the same name are refused, or one would hide the other", () => {
    expect(() => createEventConsumer([subscriber("a"), subscriber("a")])).toThrow("different names")
  })
})
