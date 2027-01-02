import { afterEach, describe, expect, test } from "bun:test"
import { deliver } from "./delivery"
import { joinChannel, resetRealtimeHub, userChannel } from "./hub"

function connect(workspaceId: string, userId: string) {
  const connection = { received: [] as unknown[], closed: false }
  joinChannel(userChannel(workspaceId, userId), {
    send: (data) => void connection.received.push(JSON.parse(data)),
    close: () => void (connection.closed = true),
  })
  return connection
}

describe("realtime/delivery", () => {
  afterEach(() => {
    resetRealtimeHub()
  })

  test("a message goes to every connection of that person, and closes none", () => {
    const [laptop, phone] = [connect("ws_1", "u_1"), connect("ws_1", "u_1")]
    const message = { type: "notification.created", entityId: "n1" }
    deliver({ workspaceId: "ws_1", userId: "u_1", message })
    expect(laptop).toEqual({ received: [message], closed: false })
    expect(phone).toEqual(laptop)
  })

  test("ended access closes the connections of that person in that workspace only", () => {
    const [laptop, phone] = [connect("ws_1", "u_1"), connect("ws_1", "u_1")]
    const [elsewhere, colleague] = [connect("ws_2", "u_1"), connect("ws_1", "u_2")]
    deliver({ workspaceId: "ws_1", userId: "u_1", message: { type: "access.ended" } })
    expect([laptop, phone].map((c) => c.closed)).toEqual([true, true])
    expect([elsewhere, colleague].map((c) => c.closed)).toEqual([false, false])
    // The browser is not told why. It connects again, and is checked then.
    expect(laptop.received).toEqual([])
  })
})
