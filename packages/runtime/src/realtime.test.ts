import { createEvent, EventBus } from "@unsealed-crm/events"
import { describe, expect, test } from "bun:test"
import { attachRealtimePublisher, type RealtimeMessage } from "./realtime"

type Sent = { workspaceId: string; userId: string; message: RealtimeMessage }

async function sentFor(event: Omit<Parameters<typeof createEvent>[0], "workspaceId">) {
  const sent: Sent[] = []
  const bus = new EventBus()
  attachRealtimePublisher(bus, async (workspaceId, userId, message) => {
    sent.push({ workspaceId, userId, message })
  })
  await bus.emit(createEvent({ workspaceId: "ws", ...event }))
  return sent
}

describe("live updates", () => {
  test("a new notification goes to its owner, not to whoever caused it", async () => {
    const sent = await sentFor({
      event: "notification.created",
      actorId: "colleague",
      entityId: "n1",
      after: { id: "n1", userId: "owner", title: "Ada is new" },
    })
    expect(sent).toMatchObject([
      {
        workspaceId: "ws",
        userId: "owner",
        message: {
          type: "notification.created",
          entityId: "n1",
          after: { title: "Ada is new" },
        },
      },
    ])
  })

  test("a deleted one still says whose it was", async () => {
    const sent = await sentFor({ event: "notification.deleted", before: { userId: "owner" } })
    expect(sent.map(({ userId }) => userId)).toEqual(["owner"])
  })

  test("'mark all as read' has no record, and is always about oneself", async () => {
    const sent = await sentFor({ event: "notification.all_read", actorId: "me" })
    expect(sent.map(({ userId }) => userId)).toEqual(["me"])
  })

  test("without a known owner it goes to nobody, and other events stay inside", async () => {
    expect(await sentFor({ event: "notification.created", actorId: "me", after: {} })).toEqual([])
    expect(await sentFor({ event: "person.created", after: { userId: "me" } })).toEqual([])
  })
})
