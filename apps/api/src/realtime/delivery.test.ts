import { afterEach, describe, expect, test } from "bun:test"
import { endConnections } from "./delivery"
import { joinChannel, resetRealtimeHub, workspaceChannel } from "./hub"

function connect(workspaceId: string, userId: string) {
  const connection = { received: [] as unknown[], closed: false }
  joinChannel(workspaceChannel(workspaceId), {
    userId,
    send: (data) => void connection.received.push(JSON.parse(data)),
    close: () => void (connection.closed = true),
  })
  return connection
}

describe("realtime/delivery", () => {
  afterEach(() => {
    resetRealtimeHub()
  })

  test("ended access closes the connections of that person in that workspace only", async () => {
    const [laptop, phone] = [connect("ws_1", "u_1"), connect("ws_1", "u_1")]
    const [elsewhere, colleague] = [connect("ws_2", "u_1"), connect("ws_1", "u_2")]
    await endConnections("ws_1", "u_1")
    expect([laptop, phone].map((c) => c.closed)).toEqual([true, true])
    expect([elsewhere, colleague].map((c) => c.closed)).toEqual([false, false])
    // The browser is not told why. It connects again, and is checked then.
    expect(laptop.received).toEqual([])
  })
})
